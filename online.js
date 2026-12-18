(()=>{
"use strict";
const $=id=>document.getElementById(id);
const cfg=window.APEX_SUPABASE_CONFIG||{};
const configured=Boolean(cfg.url&&cfg.anonKey&&window.supabase?.createClient);
const configNote=$("onlineConfig");
const setup=$("onlineSetup"),roomView=$("onlineRoom");
let client=null,room=null,players=[],channel=null,heartbeat=null,roomId=null,isHost=false,uid=null,roundPack=null;
const storageKey="apexf1-online-room-v1";
const saved=()=>{try{return JSON.parse(localStorage.getItem(storageKey)||"null")}catch{return null}};
const persist=()=>{try{localStorage.setItem(storageKey,JSON.stringify({roomId,code:room?.code,name:$("onlineName").value.trim()}))}catch{}};
const clearSaved=()=>{try{localStorage.removeItem(storageKey)}catch{}};
const msg=(id,text,bad=false)=>{const el=$(id);if(!el)return;el.textContent=text;el.className="career-feedback"+(bad?" bad":"")};
const rpc=async(name,args)=>{const {data,error}=await client.rpc(name,args);if(error)throw error;return data};
const norm=s=>String(s||"").toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i").replace(/[^a-z0-9]/g,"");
function randomRounds(){
 const candidates=[...playerMeta.values()].filter(meta=>meta&&typeof meta.name==="string"&&Array.isArray(meta.clubs));
 const rounds=[],usedPairs=new Set();
 let attempts=0;
 while(rounds.length<10&&attempts++<5000){
  const seed=candidates[Math.floor(Math.random()*candidates.length)];
  const clubs=[...new Set(seed.clubs.filter(Boolean))];
  if(clubs.length<2)continue;
  const shuffled=clubs.sort(()=>Math.random()-.5);
  const a=shuffled[0],b=shuffled.find(c=>norm(c)!==norm(a));
  if(!b)continue;
  const pairKey=[norm(a),norm(b)].sort().join("|");
  if(usedPairs.has(pairKey))continue;
  const answers=[];
  for(const meta of candidates){
   if(meta.clubs.some(c=>norm(c)===norm(a))&&meta.clubs.some(c=>norm(c)===norm(b)))answers.push(meta.name);
  }
  const unique=[...new Map(answers.map(name=>[norm(name),name])).values()];
  if(!unique.length)continue;
  usedPairs.add(pairKey);
  rounds.push({answer:unique[0],answers:unique,clubs:[a,b]});
 }
 if(rounds.length!==10)throw new Error("İki takım için 10 geçerli soru oluşturulamadı. Veritabanını yeniden yükleyip tekrar dene.");
 return rounds;
}
async function ensureClient(){
 if(!configured)throw new Error("Online bağlantı henüz yapılandırılmadı. Supabase proje bilgileri gerekli.");
 if(!client)client=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 const {data:{session}}=await client.auth.getSession();
 if(!session){const {error}=await client.auth.signInAnonymously();if(error)throw error;}
 const {data:{user}}=await client.auth.getUser();uid=user.id;
}
function showRoom(){setup.classList.add("hidden");roomView.classList.remove("hidden");$("onlineConfig").classList.add("hidden");$("onlineRoomCode").textContent=room?.code||"------"}
function showSetup(){roomView.classList.add("hidden");setup.classList.remove("hidden");$("onlineConfig").classList.toggle("hidden",configured)}
function renderPlayers(){
 const box=$("onlinePlayers");box.innerHTML="";
 for(let i=0;i<2;i++){
  const p=players[i],el=document.createElement("div");el.className="online-player"+(p?.user_id===uid?" me":"");
  const title=document.createElement("strong");title.textContent=p?.display_name||"Oyuncu bekleniyor…";
  const small=document.createElement("small");const fresh=p&&p.last_seen&&(Date.now()-new Date(p.last_seen).getTime()<60000);small.textContent=p?(fresh&&p.connected?"Bağlandı":"Yeniden bağlanması bekleniyor"):"Odaya katılınca burada görünecek";
  el.append(title,small);box.appendChild(el);
 }
 $("onlineStart").disabled=!(isHost&&players.length===2&&room?.status==="waiting");
 $("onlineStart").textContent=players.length===2?"OYUNU BAŞLAT":"ARKADAŞIN BEKLENİYOR";
}
function renderGame(){
 const active=room?.status==="playing"||room?.status==="finished";
 $("onlineGame").classList.toggle("hidden",!active);
 $("onlineStart").classList.toggle("hidden",active);
 if(!active)return;
 $("onlineRound").textContent=room.status==="finished"?"OYUN TAMAMLANDI":"TUR "+room.current_round+" / 10";
 $("onlineClues").innerHTML="";
 (room.current_clues||[]).forEach(club=>{const el=document.createElement("div");el.className="career-club";el.textContent=club;$("onlineClues").appendChild(el)});
 const scores=$("onlineScores");scores.innerHTML="";
 players.forEach(p=>{const el=document.createElement("div");el.className="online-score";const name=document.createElement("span");name.textContent=p.display_name;const score=document.createElement("b");score.textContent=p.score;el.append(name,score);scores.appendChild(el)});
 const winner=room.winner_id, resolved=Boolean(winner||room.round_result);
 $("onlineAnswer").disabled=resolved||room.status==="finished";
 $("onlineSubmit").disabled=resolved||room.status==="finished";

 $("onlinePass").disabled=resolved||room.status==="finished";
 $("onlineNext").classList.toggle("hidden",!(resolved&&isHost));
 $("onlineNext").textContent=room.current_round===10?"SONUÇLARI GÖR":"SONRAKİ TUR →";
 if(room.status==="finished"){
  const ranked=[...players].sort((a,b)=>b.score-a.score);
  const tied=ranked.length===2&&ranked[0].score===ranked[1].score;
  msg("onlineFeedback",tied?"Oyun berabere bitti! Toplam puan: "+ranked[0].score:(ranked[0]?.display_name||"Kazanan")+" oyunu kazandı · "+(ranked[0]?.score||0)+" puan.");
 }else if(winner){
  const winnerPlayer=players.find(p=>p.user_id===winner);
  msg("onlineFeedback",(winnerPlayer?.display_name||"Bir oyuncu")+" turu kazandı. Cevap: "+(room.round_result||"")+" · Sonraki turu oda sahibi başlatabilir.");
 }else if(room.round_result){
  msg("onlineFeedback",room.round_result+" · Sonraki turu oda sahibi başlatabilir.");
 }else msg("onlineFeedback","İlk doğru cevabı veren turu kazanır.");
}
async function refresh(){
 if(!roomId)return;
 const [r,p]=await Promise.all([
  client.from("online_rooms").select("*").eq("id",roomId).single(),
  client.from("online_room_players").select("user_id,display_name,score,connected,last_seen").eq("room_id",roomId).order("joined_at")
 ]);
 if(r.error)throw r.error;if(p.error)throw p.error;
 room=r.data;players=p.data||[];isHost=room.host_id===uid;
 showRoom();renderPlayers();renderGame();persist();
 msg("onlineStatus",room.status==="waiting"?"Arkadaşının katılmasını bekliyorsun.":room.status==="playing"?"Oyun devam ediyor.":"Oyun tamamlandı.");
}
function subscribe(){
 if(channel)client.removeChannel(channel);
 channel=client.channel("apex-room-"+roomId)
  .on("postgres_changes",{event:"*",schema:"public",table:"online_rooms",filter:"id=eq."+roomId},()=>refresh().catch(e=>msg("onlineStatus",e.message,true)))
  .on("postgres_changes",{event:"*",schema:"public",table:"online_room_players",filter:"room_id=eq."+roomId},()=>refresh().catch(e=>msg("onlineStatus",e.message,true)))
  .on("postgres_changes",{event:"*",schema:"public",table:"online_room_events",filter:"room_id=eq."+roomId},()=>refresh().catch(e=>msg("onlineStatus",e.message,true)))
   .subscribe((status)=>{if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED")msg("onlineStatus","Bağlantı kesildi. Aynı oda koduyla yeniden bağlanabilirsin.",true);else if(status==="SUBSCRIBED")msg("onlineStatus","Canlı bağlantı kuruldu.");});
 if(heartbeat)clearInterval(heartbeat);
 heartbeat=setInterval(()=>{if(roomId)rpc("online_ping_room",{p_room:roomId}).catch(()=>{})},20000);
}
async function attachRoom(id,code,host=false){
 roomId=id;isHost=host;subscribe();await refresh();$("onlineRoomCode").textContent=code||room.code;
}
async function createRoom(){
 const name=$("onlineName").value.trim();if(!name)throw new Error("Önce oyuncu adını yaz.");
 $("onlineCreate").disabled=true;msg("onlineStatus","Oda hazırlanıyor…");
 await ensureClient();await ensureSquadDatabase();
 roundPack=randomRounds();
 const result=await rpc("online_create_room",{p_name:name,p_rounds:roundPack});
 await attachRoom(result.room_id,result.code,true);
}
async function joinRoom(){
 const name=$("onlineName").value.trim(),code=$("onlineCode").value.trim().toUpperCase();
 if(!name||!code)throw new Error("Oyuncu adını ve oda kodunu gir.");
 $("onlineJoin").disabled=true;await ensureClient();
 const result=await rpc("online_join_room",{p_code:code,p_name:name});
 await attachRoom(result.room_id,result.code,false);
}
async function startGame(){await rpc("online_start_room",{p_room:roomId});await refresh()}
async function submitAnswer(){
 const answer=$("onlineAnswer").value.trim();if(!answer)return;
 $("onlineSubmit").disabled=true;
 try{const result=await rpc("online_submit_answer",{p_room:roomId,p_answer:answer});if(result.correct)msg("onlineFeedback","Doğru! +"+result.points+" puan · "+result.answer);else msg("onlineFeedback",result.finished?"Bu turun kazananı belli oldu.":"Yanlış cevap, tekrar dene.");await refresh()}
 catch(e){msg("onlineFeedback",e.message,true)}
 finally{if(!room?.winner_id)$("onlineSubmit").disabled=false}
}
async function nextRound(){await rpc("online_next_round",{p_room:roomId});await refresh();$("onlineAnswer").value=""}
async function revealClue(){try{await rpc("online_reveal_clue",{p_room:roomId});await refresh()}catch(e){msg("onlineFeedback",e.message,true)}}
async function passRound(){try{await rpc("online_pass_round",{p_room:roomId});await refresh()}catch(e){msg("onlineFeedback",e.message,true)}}
async function leaveRoom(){
 if(roomId){try{await rpc("online_leave_room",{p_room:roomId})}catch{}}
 if(channel)await client.removeChannel(channel);if(heartbeat)clearInterval(heartbeat);
 roomId=null;room=null;players=[];isHost=false;roundPack=null;clearSaved();showSetup();msg("onlineStatus","Odadan ayrıldın.");
}
$("onlineCreate").addEventListener("click",()=>createRoom().catch(e=>msg("onlineSetupFeedback",e.message,true)).finally(()=>{$("onlineCreate").disabled=false}));
$("onlineJoin").addEventListener("click",()=>joinRoom().catch(e=>msg("onlineSetupFeedback",e.message,true)).finally(()=>{$("onlineJoin").disabled=false}));
$("onlineStart").addEventListener("click",()=>startGame().catch(e=>msg("onlineStatus",e.message,true)));
$("onlineSubmit").addEventListener("click",submitAnswer);
$("onlineAnswer").addEventListener("keydown",e=>{if(e.key==="Enter")submitAnswer()});

$("onlinePass").addEventListener("click",passRound);
$("onlineNext").addEventListener("click",()=>nextRound().catch(e=>msg("onlineFeedback",e.message,true)));
$("onlineCopy").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(room.code);$("onlineCopy").textContent="KOPYALANDI";setTimeout(()=>$("onlineCopy").textContent="KODU KOPYALA",1600)}catch{msg("onlineStatus","Oda kodu: "+room.code)}});
$("onlineLeave").addEventListener("click",leaveRoom);
$("onlineCode").addEventListener("input",e=>{e.target.value=e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,"")});
if(!configured){configNote.classList.remove("hidden")}else{
 configNote.classList.add("hidden");
 const old=saved();if(old?.name)$("onlineName").value=old.name;
 ensureClient().then(async()=>{
  if(old?.roomId&&old?.code&&old?.name){
   $("onlineCode").value=old.code;
   const joined=await rpc("online_join_room",{p_code:old.code,p_name:old.name});
   await attachRoom(joined.room_id,joined.code, false);
  }
 }).catch(e=>msg("onlineStatus",e.message,true));
}
showSetup();
})();