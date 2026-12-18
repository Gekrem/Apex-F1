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
let onlineDatabasePromise=null;
async function ensureSquadDatabase(){
 if(typeof playerDb!=="undefined"&&playerDb&&playerMeta?.size)return;
 if(onlineDatabasePromise)return onlineDatabasePromise;
 onlineDatabasePromise=(async()=>{
  const response=await fetch("./players-db.json",{cache:"no-store"});
  if(!response.ok)throw new Error("Oyuncu veritabanı yüklenemedi ("+response.status+"). Sayfayı yenileyip tekrar dene.");
  const data=await response.json();
  if(!Number.isInteger(data.playerCount)||data.playerCount<10000||!Array.isArray(data.players)||data.players.length!==data.playerCount||!Array.isArray(data.clubs))throw new Error("Oyuncu veritabanı doğrulaması başarısız.");
  playerIndex=new Map();playerMeta=new Map();clubNameSet=new Set(data.clubs.map(norm));
  for(const p of data.players){
   if(!p||typeof p.name!=="string"||!Array.isArray(p.clubs))continue;
   const key=norm(p.name);if(!key)continue;
   if(!playerIndex.has(key))playerIndex.set(key,[]);
   playerIndex.get(key).push(new Set(p.clubs.map(norm)));
   if(!playerMeta.has(key))playerMeta.set(key,{name:p.name,clubs:p.clubs});
  }
  const aliases={"George Hagi":"Gheorghe Hagi","Gica Hagi":"Gheorghe Hagi","Elvir Baljic":"Elvir Baljić","Flavio Conceicao":"Flávio Conceição","Frank Kessie":"Franck Kessié"};
  for(const [alias,canonical] of Object.entries(aliases)){
   const records=playerIndex.get(norm(canonical));
   if(records)playerIndex.set(norm(alias),[...(playerIndex.get(norm(alias))||[]),...records]);
  }
  allPlayers=[...new Set(data.players.map(p=>p.name).filter(Boolean))];
  const entries=[];
  for(const name of allPlayers){
   const full=norm(name);if(full)entries.push(full+"\\t"+name);
   for(const part of name.split(/\\s+/)){const token=norm(part);if(token&&token!==full)entries.push(token+"\\t"+name);}
  }
  entries.sort();searchEntries=entries.filter((entry,i)=>i===0||entry!==entries[i-1]);
  playerDb=true;
 })().catch(error=>{onlineDatabasePromise=null;throw error});
 return onlineDatabasePromise;
}
function hideOnlineSuggestions(){const box=$("onlineSuggestions");if(box){box.classList.remove("open");box.innerHTML="";}}
function renderOnlineSuggestions(){
 const input=$("onlineAnswer"),box=$("onlineSuggestions");if(!input||!box)return;
 const q=norm(input.value.trim());if(!q||!room||room.status!=="playing"||room.winner_id||room.round_result){hideOnlineSuggestions();return;}
 const names=[...playerMeta.values()].filter(m=>m&&m.name).map(m=>m.name);
 const valid=(roundPack?.[room.current_round-1]?.answers)||[];
 const matches=name=>{const n=norm(name);return n.startsWith(q)||name.split(/\s+/).some(part=>norm(part).startsWith(q));};
 const validMatches=valid.filter(matches);
 const other=names.filter(n=>matches(n)&&!valid.some(v=>norm(v)===norm(n))).slice(0,100);
 const ranked=[...validMatches,...other].slice(0,9);box.innerHTML="";
 if(!ranked.length){hideOnlineSuggestions();return;}
 ranked.forEach(name=>{const btn=document.createElement("button");btn.type="button";btn.className="suggestion"+(valid.some(v=>norm(v)===norm(name))?"":" other");const strong=document.createElement("strong");strong.textContent=name;const tag=document.createElement("small");tag.textContent=valid.some(v=>norm(v)===norm(name))?"DOĞRU OLABİLİR":"OYUNCU";btn.append(strong,tag);btn.addEventListener("mousedown",e=>e.preventDefault());btn.addEventListener("click",()=>{input.value=name;hideOnlineSuggestions();input.focus();});box.appendChild(btn);});
 box.classList.add("open");
}
function randomRounds(){
 const candidates=[...playerMeta.values()].filter(m=>m&&typeof m.name==="string"&&Array.isArray(m.clubs)&&m.clubs.length>=2);
 const familiarClubs=["Barcelona","Real Madrid","Manchester United","Manchester City","Liverpool","Chelsea","Arsenal","Tottenham","Paris Saint-Germain","Bayern","Juventus","Inter","AC Milan","Atletico","Borussia Dortmund","Ajax","Galatasaray","Fenerbahçe","Beşiktaş","Roma","Napoli","Porto","Benfica","Sevilla","Valencia","Monaco","Marseille","Lyon","Leicester","Everton","West Ham","Newcastle"];
 const familiarPlayers=new Set(["lionelmessi","cristianoronaldo","neymar","gare thbale".replace(/ /g,""),"lukamodric","tonikroos","sergioramos","angeldimaria","zlatanibrahimovic","edinsoncavani","kylianmbappe","erlinghaaland","mohamedsalah","sadiomane","robertofirmino","kevindebruyne","raheemsterling","edenhazard","romelulukaku","paulpogba","antoinegriezmann","ngolokante","oliviergiroud","edindzeko","wesleysneijder","arjenrobben","franckribery","goranpandev","ardaturan","burakyilmaz","hakancalhanoglu","cenktosun","ricardoquaresma","didierdrogba","radamelfalcao","jamesrodriguez","mesutozil","alexissanchez","aubameyang","mariobalotelli","fernandotorres","davidvilla","waynerooney","robinvanpersie","carlostevez","yayatoure","cescfabregas","thiagosilva","jordialba","danialves","pepe","ivanrakitic","mariomandzukic","mariogotze","bastianschweinsteiger","xabialonso","gonzalohiguain","paulodybala","ilkaygundogan","harrykane","christianeriksen","christianpulisic","hakimziyech","riyadmahrez"]);
 const clubPlayers=new Map();
 for(const meta of candidates)for(const club of new Set(meta.clubs.filter(Boolean))){const key=norm(club);if(!clubPlayers.has(key))clubPlayers.set(key,{name:club,players:[]});clubPlayers.get(key).players.push(meta);}
 const clubs=[...clubPlayers.values()].filter(c=>c.players.length>=2);
 const popular=club=>familiarClubs.some(c=>norm(club).includes(norm(c)));
 const pairPool=new Map();
 for(let attempt=0;attempt<700&&pairPool.size<350;attempt++){
  const seed=candidates[Math.floor(Math.random()*candidates.length)];
  const own=[...new Set(seed.clubs.filter(Boolean))];if(own.length<2)continue;
  const a=own[Math.floor(Math.random()*own.length)];
  const b=own.filter(c=>norm(c)!==norm(a))[Math.floor(Math.random()*Math.max(1,own.length-1))];
  if(!b)continue;
  const ka=norm(a),kb=norm(b),key=[ka,kb].sort().join("|");if(pairPool.has(key))continue;
  const ca=clubPlayers.get(ka),cb=clubPlayers.get(kb);if(!ca||!cb)continue;
  const smaller=ca.players.length<cb.players.length?ca.players:cb.players;
  const other=new Set((smaller===ca.players?cb.players:ca.players).map(m=>norm(m.name)));
  const answers=[...new Map(smaller.filter(m=>other.has(norm(m.name))).map(m=>[norm(m.name),m.name])).values()];
  if(!answers.length)continue;
  const familiarCount=answers.filter(n=>familiarPlayers.has(norm(n))).length;
  const isEasy=(popular(a)||popular(b))&&answers.length>=2&&(familiarCount>0||answers.length>=5);
  const score=(popular(a)?1:0)+(popular(b)?1:0)+Math.min(answers.length,10)/10+familiarCount*3;
  pairPool.set(key,{key,clubs:[a,b],answers,score,isEasy});
 }
 const pool=[...pairPool.values()],rounds=[],used=new Set();
 while(rounds.length<10&&pool.some(p=>!used.has(p.key))){
  const easy=pool.filter(p=>!used.has(p.key)&&p.isEasy),any=pool.filter(p=>!used.has(p.key));
  const source=easy.length&&Math.random()<.72?easy:any;
  const total=source.reduce((sum,p)=>sum+Math.max(.2,p.score),0);let ticket=Math.random()*total,picked=source[0];
  for(const p of source){ticket-=Math.max(.2,p.score);if(ticket<=0){picked=p;break}}
  used.add(picked.key);
  const answers=[...picked.answers].sort((x,y)=>(familiarPlayers.has(norm(y))?1:0)-(familiarPlayers.has(norm(x))?1:0));
  rounds.push({answer:answers[0],answers,clubs:picked.clubs});
 }
 if(rounds.length!==10)throw new Error("10 geçerli iki takım sorusu oluşturulamadı.");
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
 $("onlineRoom").classList.toggle("online-playing",active);
 if(!active)return;
 $("onlineRound").textContent=room.status==="finished"?"10 / 10":room.current_round+" / 10";
 const scoreBox=$("onlineScores");scoreBox.innerHTML="";
 players.forEach((p,i)=>{if(i){const sep=document.createElement("span");sep.textContent="—";scoreBox.appendChild(sep)}const name=document.createElement("span");name.textContent=p.display_name;const score=document.createElement("b");score.textContent=p.score;scoreBox.append(name,score)});
 $("onlineProgress").style.width=(Math.min(10,Math.max(0,room.current_round))/10*100)+"%";
 const clubs=$("onlineClues");clubs.innerHTML="";
 (room.current_clues||[]).slice(0,2).forEach((club,i)=>{
  if(i){const versus=document.createElement("div");versus.className="versus";versus.textContent="VS";clubs.appendChild(versus)}
  const card=document.createElement("div");card.className="club";
  const label=document.createElement("small");label.textContent=i===0?"TAKIM 01":"TAKIM 02";
  const crest=document.createElement("div");crest.className="crest";crest.textContent=club.split(/\s+/).map(x=>x[0]).join("").slice(0,3).toUpperCase();
  const name=document.createElement("div");name.className="club-name";name.textContent=club;
  card.append(label,crest,name);clubs.appendChild(card);
 });
 const winner=room?.winner_id,resolved=Boolean(winner||room?.round_result);
 $("onlineAnswer").disabled=resolved||room.status==="finished";
 $("onlineSubmit").disabled=resolved||room.status==="finished";
 $("onlinePass").disabled=resolved||room.status==="finished";
 $("onlineNext").classList.toggle("hidden",!(resolved&&isHost));
 $("onlineNext").textContent=room.current_round===10?"SONUÇLARI GÖR":"SONRAKİ TUR →";
 if(room.status==="finished"){
  const ranked=[...players].sort((a,b)=>b.score-a.score),tied=ranked.length===2&&ranked[0].score===ranked[1].score;
  msg("onlineFeedback",tied?"Oyun berabere bitti! Toplam puan: "+ranked[0].score:(ranked[0]?.display_name||"Kazanan")+" oyunu kazandı · "+(ranked[0]?.score||0)+" puan.");
 }else if(winner){
  const p=players.find(x=>x.user_id===winner);msg("onlineFeedback",(p?.display_name||"Bir oyuncu")+" turu kazandı. Cevap: "+(room.round_result||"")+" · Sonraki turu oda sahibi başlatabilir.");
 }else if(room.round_result)msg("onlineFeedback",room.round_result+" · Sonraki turu oda sahibi başlatabilir.");
 else msg("onlineFeedback","İlk doğru cevabı veren turu kazanır.");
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
 await ensureSquadDatabase();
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
 await ensureSquadDatabase();
 const name=$("onlineName").value.trim(),code=$("onlineCode").value.trim().toUpperCase();
 if(!name||!code)throw new Error("Oyuncu adını ve oda kodunu gir.");
 $("onlineJoin").disabled=true;await ensureClient();
 const result=await rpc("online_join_room",{p_code:code,p_name:name});
 await attachRoom(result.room_id,result.code,false);
}
async function startGame(){await rpc("online_start_room",{p_room:roomId});await refresh()}
async function submitAnswer(){
 hideOnlineSuggestions();
 const answer=$("onlineAnswer").value.trim();if(!answer)return;
 $("onlineSubmit").disabled=true;
 try{const result=await rpc("online_submit_answer",{p_room:roomId,p_answer:answer});if(result.correct)msg("onlineFeedback","Doğru! +"+result.points+" puan · "+result.answer);else msg("onlineFeedback",result.finished?"Bu turun kazananı belli oldu.":"Yanlış cevap, tekrar dene.");await refresh()}
 catch(e){msg("onlineFeedback",e.message,true)}
 finally{if(!room?.winner_id)$("onlineSubmit").disabled=false}
}
async function nextRound(){await rpc("online_next_round",{p_room:roomId});await refresh();$("onlineAnswer").value="";hideOnlineSuggestions()}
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
$("onlineAnswer").addEventListener("input",renderOnlineSuggestions);
$("onlineAnswer").addEventListener("focus",renderOnlineSuggestions);
$("onlineAnswer").addEventListener("keydown",e=>{if(e.key==="Enter"){hideOnlineSuggestions();submitAnswer()}});
document.addEventListener("click",e=>{if(!e.target.closest(".online-answer-wrap"))hideOnlineSuggestions()});

$("onlinePass").addEventListener("click",passRound);
$("onlineNext").addEventListener("click",()=>nextRound().catch(e=>msg("onlineFeedback",e.message,true)));
$("onlineCopy").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(room.code);$("onlineCopy").textContent="KOPYALANDI";setTimeout(()=>$("onlineCopy").textContent="KODU KOPYALA",1600)}catch{msg("onlineStatus","Oda kodu: "+room.code)}});
$("onlineLeave").addEventListener("click",leaveRoom);
$("onlineLeaveGame").addEventListener("click",leaveRoom);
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