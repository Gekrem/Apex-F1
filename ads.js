(()=> {
  "use strict";
  const cfg=window.FTROOM_ADSENSE||{};
  const client=String(cfg.client||"").trim();
  if(!/^ca-pub-\d{16}$/.test(client)) return;
  const slots=cfg.slots||{};
  const placements=[...document.querySelectorAll(".ftroom-ad[data-ad-placement]")];
  const valid=placements.map(el=>({el,slot:String(slots[el.dataset.adPlacement]||"").trim()}))
    .filter(item=>/^\d{8,20}$/.test(item.slot));
  if(!valid.length) return;
  if(!document.querySelector('script[data-ftroom-adsense="true"]')){
    const script=document.createElement("script");
    script.async=true;
    script.crossOrigin="anonymous";
    script.dataset.ftroomAdsense="true";
    script.src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client="+encodeURIComponent(client);
    document.head.appendChild(script);
  }
  valid.forEach(({el,slot})=>{
    const ad=document.createElement("ins");
    ad.className="adsbygoogle";
    ad.style.display="block";
    ad.dataset.adClient=client;
    ad.dataset.adSlot=slot;
    ad.dataset.adFormat="auto";
    ad.dataset.fullWidthResponsive="true";
    el.appendChild(ad);
    el.classList.add("is-active");
    try{(window.adsbygoogle=window.adsbygoogle||[]).push({});}
    catch(error){el.classList.remove("is-active");el.replaceChildren();console.warn("FTROOM reklam alanı yüklenemedi.",error);}
  });
})();
