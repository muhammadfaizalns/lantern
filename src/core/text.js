/* Text normalisation and similarity, tuned for business data: company and person names,
 * e-mails, phone numbers, tax ids, product codes and URLs.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  const stripAccents = (s) => String(s).normalize("NFKD").replace(/[̀-ͯ]/g, "");

  /** lowercase, no accents, punctuation -> space, single spaces */
  function norm(s) {
    if (s === null || s === undefined || s === false) return "";
    return stripAccents(String(s))
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  // Legal forms and filler words that don't distinguish companies.
  const LEGAL = new Set(
    `the and co company corp corporation inc incorporated ltd limited llc llp lp plc pty pte pvt
     gmbh ag kg ohg ug mbh sa sas sarl sasu sl slu srl spa snc bv nv vof oy ab as asa aps
     kk kft zrt sp zoo sro spol doo dd oü sia uab ehf
     group holding holdings international intl trading enterprises enterprise services solutions`
      .split(/\s+/)
      .filter(Boolean),
  );

  /** Name with legal forms removed: "The ACME Pty. Ltd." -> "acme" */
  function coreName(s) {
    const toks = norm(s).split(" ").filter(Boolean);
    const kept = toks.filter((t) => !LEGAL.has(t));
    return (kept.length ? kept : toks).join(" ");
  }

  const FREE_MAIL = new Set(
    "gmail.com googlemail.com yahoo.com yahoo.co.uk yahoo.fr hotmail.com hotmail.co.uk hotmail.fr outlook.com live.com msn.com icloud.com me.com mac.com aol.com proton.me protonmail.com gmx.com gmx.de gmx.net web.de mail.com yandex.com yandex.ru mail.ru zoho.com bigpond.com bigpond.net.au optusnet.com.au qq.com 163.com example.com".split(" "),
  );

  function email(s) {
    const m = String(s || "").trim().toLowerCase().match(/[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/);
    if (!m) return "";
    let [local, dom] = m[0].split("@");
    if (dom === "googlemail.com") dom = "gmail.com";
    if (dom === "gmail.com") local = local.replace(/\./g, "");
    local = local.replace(/\+.*$/, "");
    return `${local}@${dom}`;
  }

  function emailDomain(s) {
    const e = email(s);
    return e ? e.split("@")[1] : "";
  }

  const isFreeMail = (dom) => FREE_MAIL.has(dom);

  const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}$/i;
  const validEmail = (s) => EMAIL_RE.test(String(s || "").trim());

  /** Digits only (last 10). Compare with suffix matching: +61 2 9999 0000 ~ (02) 9999 0000. */
  function phone(s) {
    const d = String(s || "").replace(/\D+/g, "");
    if (d.length < 7) return "";
    return d.slice(-10);
  }

  function vat(s) {
    return stripAccents(String(s || "")).toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function code(s) {
    return String(s || "").trim().toUpperCase().replace(/[\s_.-]+/g, "");
  }

  function url(s) {
    const t = String(s || "").trim().toLowerCase();
    if (!t) return "";
    return t.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
  }

  /** Jaro-Winkler similarity in [0, 1]. */
  function jaroWinkler(a, b) {
    if (a === b) return a ? 1 : 0;
    if (!a || !b) return 0;
    const la = a.length;
    const lb = b.length;
    const range = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
    const ma = new Array(la).fill(false);
    const mb = new Array(lb).fill(false);
    let m = 0;
    for (let i = 0; i < la; i++) {
      const lo = Math.max(0, i - range);
      const hi = Math.min(i + range + 1, lb);
      for (let j = lo; j < hi; j++) {
        if (mb[j] || a[i] !== b[j]) continue;
        ma[i] = mb[j] = true;
        m++;
        break;
      }
    }
    if (!m) return 0;
    let t = 0;
    let k = 0;
    for (let i = 0; i < la; i++) {
      if (!ma[i]) continue;
      while (!mb[k]) k++;
      if (a[i] !== b[k]) t++;
      k++;
    }
    const jaro = (m / la + m / lb + (m - t / 2) / m) / 3;
    let p = 0;
    while (p < 4 && a[p] === b[p]) p++;
    return jaro + p * 0.1 * (1 - jaro);
  }

  function levenshtein(a, b, max = Infinity) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        best = Math.min(best, cur[j]);
      }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  /** Token-set similarity: order-independent, robust to extra words ("Smith, John" vs "John Smith"). */
  function tokenSet(a, b) {
    const ta = new Set(a.split(" ").filter(Boolean));
    const tb = new Set(b.split(" ").filter(Boolean));
    if (!ta.size || !tb.size) return 0;
    let inter = 0;
    for (const t of ta) if (tb.has(t)) inter++;
    if (inter === Math.min(ta.size, tb.size) && inter > 0) return inter === Math.max(ta.size, tb.size) ? 1 : 0.9;
    // fuzzy token matching for typos
    let fuzzy = 0;
    for (const x of ta) {
      let best = 0;
      for (const y of tb) best = Math.max(best, jaroWinkler(x, y));
      fuzzy += best;
    }
    return fuzzy / Math.max(ta.size, tb.size);
  }

  /** Best of character and token similarity for two names (already normalised). */
  function nameSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const sorted = (s) => s.split(" ").sort().join(" ");
    return Math.max(jaroWinkler(a, b), jaroWinkler(sorted(a), sorted(b)), tokenSet(a, b));
  }

  /** Simple phonetic key (Soundex) for blocking. */
  function soundex(s) {
    const t = norm(s).replace(/[^a-z]/g, "");
    if (!t) return "";
    const codes = { b: 1, f: 1, p: 1, v: 1, c: 2, g: 2, j: 2, k: 2, q: 2, s: 2, x: 2, z: 2, d: 3, t: 3, l: 4, m: 5, n: 5, r: 6 };
    let out = t[0].toUpperCase();
    let last = codes[t[0]] || 0;
    for (const ch of t.slice(1)) {
      const c = codes[ch] || 0;
      if (c && c !== last) out += c;
      if (ch !== "h" && ch !== "w") last = c;
      if (out.length === 4) break;
    }
    return out.padEnd(4, "0");
  }

  /** Similarity of a header to a field name/label, for column mapping. */
  function headerScore(header, candidate) {
    const a = norm(header).replace(/\bid\b/g, "").trim();
    const b = norm(candidate).replace(/\bid\b/g, "").trim();
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.replace(/ /g, "") === b.replace(/ /g, "")) return 0.97;
    return Math.max(jaroWinkler(a, b) * 0.85, tokenSet(a, b) * 0.85);
  }

  NS.text = { norm, coreName, stripAccents, email, emailDomain, isFreeMail, validEmail, phone, vat, code, url, jaroWinkler, levenshtein, tokenSet, nameSimilarity, soundex, headerScore };
  if (typeof module !== "undefined") module.exports = NS.text;
})();
