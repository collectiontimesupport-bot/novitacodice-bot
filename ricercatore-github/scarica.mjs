// Ogni mattina scarica le pagine che bloccano Cloudflare e le consegna al Worker del ricercatore.
// Prima prova diretta; se il sito blocca, usa il lettore gratuito r.jina.ai (una pagina ogni 4 secondi).
const WORKER = "https://novita-aziende-bot.taglientedomenico1.workers.dev";
const UA = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "it-IT,it;q=0.9,en;q=0.8",
};
const BLOCCATO = /Attention Required!? \| Cloudflare|<title>Access Denied|Request unsuccessful\. Incapsula|Just a moment\.\.\./i;
const pausa = (ms) => new Promise(r => setTimeout(r, ms));
const conTempo = (ms) => AbortSignal.timeout(ms);

async function diretta(f) {
  const r = await fetch(f.url, { headers: UA, redirect: "follow", signal: conTempo(30000) });
  if (!r.ok) throw new Error("risposta " + r.status);
  const t = f.codifica ? new TextDecoder(f.codifica).decode(await r.arrayBuffer()) : await r.text();
  if (BLOCCATO.test(t.slice(0, 3000))) throw new Error("bloccata");
  return t;
}
async function lettore(f) {
  for (let prova = 1; prova <= 3; prova++) {
    const r = await fetch("https://r.jina.ai/" + f.url, { headers: { "X-Return-Format": f.formato || "html" }, signal: conTempo(60000) });
    if (r.status === 429) { await pausa(15000 * prova); continue; }
    if (!r.ok) throw new Error("lettore " + r.status);
    const t = await r.text();
    if (t.length < 1000) throw new Error("lettore: risposta corta: " + t.slice(0, 150).replace(/\s+/g, " "));
    if (/Attention Required|Access Denied|cf-error/i.test(t.slice(0, 3000))) throw new Error("bloccata anche dal lettore");
    return t;
  }
  throw new Error("lettore occupato (429)");
}

const elenco = await (await fetch(WORKER + "/elenco-github")).json();
const pagine = {}, mancanti = [];
for (const f of elenco) {
  let t = null, motivo = "";
  if (!f.lettore) { try { t = await diretta(f); } catch (e) { motivo = e.message + (e.cause ? " (" + (e.cause.code || e.cause.message) + ")" : ""); } }
  if (t === null) {
    try { t = await lettore(f); } catch (e) { motivo += (motivo ? " / " : "") + e.message; }
    await pausa(4000);
  }
  if (t !== null && t.length >= 50) { pagine[f.id] = t; console.log("✅ " + f.id + " (" + t.length + ")"); }
  else { mancanti.push(f.id); console.log("❌ " + f.id + " – " + motivo); }
}

// Firma di GitHub (OIDC): il Worker accetta solo pagine che arrivano da questo repository.
const tok = await (await fetch(process.env.ACTIONS_ID_TOKEN_REQUEST_URL + "&audience=novita-aziende-bot", { headers: { Authorization: "Bearer " + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN } })).json();
const r = await fetch(WORKER + "/deposito", { method: "POST", headers: { Authorization: "Bearer " + tok.value, "content-type": "application/json" }, body: JSON.stringify({ pagine, mancanti }) });
console.log("Consegna al Worker: " + r.status + " " + await r.text());
console.log("Scaricate " + Object.keys(pagine).length + " su " + elenco.length + (mancanti.length ? ". Mancano: " + mancanti.join(", ") : ""));
if (!r.ok) process.exit(1);
