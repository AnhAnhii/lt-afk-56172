import { chromium } from "playwright";

const GAME_URL = process.env.LT_URL || "http://202.189.18.106:81/";
const USERNAME = process.env.LT_USER || "";
const PASSWORD = process.env.LT_PASS || "";
const SERVER = String(process.env.LT_SERVER || "S2").trim();
const DURATION_MIN = Number(process.env.LT_DURATION_MIN ?? "335"); // 335m (<6h GitHub Actions cap), 0 = unlimited
const STOP_ON_KICK = process.env.LT_STOP_ON_KICK === "1";

if (!USERNAME || !PASSWORD) {
  console.error("Missing LT_USER or LT_PASS environment variables.");
  process.exit(1);
}

const TARGET_FB_ID = 56172;
const REENTER_CHECK_MS = 15000;
const STATUS_LOG_MS = 60000;

function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e8) return (n / 1e8).toFixed(2) + "亿";
  if (n >= 1e4) return (n / 1e4).toFixed(1) + "万";
  return Math.floor(n).toLocaleString("en-US");
}

async function loginAndBoot(page) {
  const preUrl = new URL("login1.php", GAME_URL).toString();
  const t0 = Date.now();
  try {
    const res = await fetch(preUrl, { signal: AbortSignal.timeout(10000) });
    console.log(`[BOOT] Preflight ${preUrl} -> HTTP ${res.status} (${Date.now() - t0}ms)`);
  } catch (e) {
    console.warn(`[BOOT] Preflight ${preUrl} failed (${Date.now() - t0}ms): ${e?.name || ""} ${e?.message || e}`);
  }

  await page.route("**/*libs.baidu.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "/* stubbed */" })
  );

  await page.route("**/manifest.json*", async (route) => {
    const resp = await route.fetch();
    let text = await resp.text();
    try {
      const json = JSON.parse(text);
      if (Array.isArray(json.game)) {
        json.game = json.game.filter((s) => !String(s).includes("role-detail-paren.js"));
      }
      text = JSON.stringify(json);
    } catch (_) {}
    await route.fulfill({ response: resp, body: text, contentType: "application/json" });
  });

  await page.goto(GAME_URL, { waitUntil: "commit", timeout: 30000 });

  let loginFrame = null;
  for (let i = 0; i < 30; i++) {
    loginFrame = page.frames().find((f) => f.url().includes("login1.php"));
    if (loginFrame && (await loginFrame.locator("#username").count().catch(() => 0)) > 0) break;
    await page.waitForTimeout(1000);
  }
  if (!loginFrame) loginFrame = page;

  if ((await loginFrame.locator("#username").count()) > 0) {
    console.log("[BOOT] Submitting login form...");
    await loginFrame.locator("#username").fill(USERNAME);
    await loginFrame.locator("#password").fill(PASSWORD);
    await loginFrame.evaluate(() => typeof checkLoginForm === "function" && checkLoginForm());
    for (let i = 0; i < 20; i++) {
      if (page.frames().some((f) => f.url().includes("indexlogin.html"))) break;
      await page.waitForTimeout(1000);
    }
  }

  let lf = null;
  for (let i = 0; i < 30; i++) {
    lf = page.frames().find((f) => f.url().includes("indexlogin.html"));
    if (lf) {
      const ready = await lf.evaluate(() => Boolean(window.Main?.init?.openId && window.Main?.init?.selectSerInfo)).catch(() => false);
      if (ready) break;
    }
    await page.waitForTimeout(1000);
  }
  if (!lf) throw new Error("indexlogin.html frame not found after login");

  const picked = await lf.evaluate(async (srvQuery) => {
    const mi = window.Main?.init;
    if (!mi) return null;

    let list = Array.isArray(mi.serverlist) ? mi.serverlist : [];
    if (list.length === 0 && mi.openId) {
      try {
        const res = await fetch(`/games/service.php?account=${encodeURIComponent(mi.openId)}`);
        const data = await res.json();
        if (Array.isArray(data?.serverlist)) list = data.serverlist;
      } catch (_) {}
    }

    const q = srvQuery.toUpperCase();
    const numMatch = q.match(/(\d+)/);
    const numStr = numMatch ? numMatch[1] : "";

    let found = list.find((s) => {
      const name = String(s.srvname || s.name || "").toUpperCase();
      return name.includes(q) || (numStr && (String(s.ID) === numStr || String(s.index) === numStr));
    });

    if (!found && numStr) {
      const idx = Number(numStr);
      found = {
        ...(mi.selectSerInfo || {}),
        srvname: `S${idx}`,
        ip: mi.selectSerInfo?.ip || "202.189.18.106",
        port: String(9000 + idx),
        index: idx,
        status: 0,
        ID: idx,
        pf: mi.selectSerInfo?.pf || "test",
        aid: idx
      };
    }

    if (found) {
      if (typeof mi.onClickList2 === "function") mi.onClickList2({ item: found });
      else mi.selectSerInfo = found;
      if (mi.serviceLabel) mi.serviceLabel.text = found.srvname || found.name || q;
    }
    if (typeof mi.closeGongGaoFuncton === "function") mi.closeGongGaoFuncton();
    if (typeof mi.onButtonClick === "function") mi.onButtonClick();

    return found ? { name: found.srvname || found.name, port: found.port, id: found.ID, clickedStart: typeof mi.onButtonClick === "function" } : null;
  }, SERVER);

  console.log(`[BOOT] Selected server:`, picked || SERVER);
  if (!picked?.clickedStart) {
    await page.mouse.click(478, 178).catch(() => {});
    await page.waitForTimeout(300);
    await page.mouse.click(270, 660).catch(() => {});
  }

  let gameFrame = null;
  for (let i = 0; i < 60; i++) {
    const candidate = page.frames().find((f) => f.url().includes("index.html"));
    if (candidate) {
      const ok = await candidate.evaluate(() => Boolean(
        window.Actor?.actorID &&
        window.GlobalConfig?.ItemConfig &&
        window.UserBag?.ins?.()?.bagModel?.[0] &&
        window.SoloBossSys?.ins
      )).catch(() => false);
      if (ok) {
        gameFrame = candidate;
        break;
      }
    }
    await page.waitForTimeout(1500);
  }
  if (!gameFrame) throw new Error("Timed out waiting for game frame to load actor");

  await page.waitForTimeout(2000);
  return gameFrame;
}

async function ensureIn56172(gameFrame) {
  return gameFrame.evaluate((fbTarget) => {
    const bag = UserBag.ins();
    const arr = (bag?.bagModel?.[0]) || [];
    let lf = 0;
    for (const it of arr) {
      if (it && it.configID === 1200105) lf += Number(it.count) || 0;
    }

    const fbId = Number(window.GameMap?.fubenID || 0);
    let enteredNow = false;
    if (fbId !== fbTarget) {
      try {
        SoloBossSys.ins().sendChallenge(7, 1);
        enteredNow = true;
      } catch (_) {}
    }

    try { PlayFun.ins()?.openAuto?.(); } catch (_) {}
    try { GameLogic.ins()?.startPkBoss?.(); } catch (_) {}

    // Auto-smelt equip bag if nearly full so drops never stall
    try {
      const eqBag = bag?.bagModel?.[1] || [];
      if (eqBag.length >= 60) {
        UserEquip.ins()?.sendSmeltEquip?.(0, eqBag.slice(0, 60));
      }
    } catch (_) {}

    return {
      actorID: Actor.actorID,
      name: Actor.myName,
      power: Actor.power,
      fbId,
      enteredNow,
      lf,
      disconnected: GameSocket.ins()?._socketStatus === 4
    };
  }, TARGET_FB_ID);
}

async function runSession() {
  const startMs = Date.now();
  const maxMs = DURATION_MIN > 0 ? DURATION_MIN * 60 * 1000 : Infinity;

  let browser = null;
  let startLf = null;
  const sessionBootAt = Date.now();
  let lastLogAt = Date.now();

  while (Date.now() - startMs < maxMs) {
    try {
      browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const context = await browser.newContext({ viewport: { width: 540, height: 960 } });
      const page = await context.newPage();

      let kickedMsg = "";
      page.on("dialog", async (dlg) => {
        kickedMsg = dlg.message();
        await dlg.dismiss().catch(() => {});
      });

      const gameFrame = await loginAndBoot(page);
      const initSnap = await ensureIn56172(gameFrame);
      if (startLf === null) startLf = initSnap.lf;
      lastLogAt = Date.now();
      console.log(`[AFK] Logged in: ${initSnap.name} (ID ${initSnap.actorID}) | Power ${initSnap.power} | 灵符 ${fmtNum(initSnap.lf)} | Map ${initSnap.fbId}`);
      if (initSnap.enteredNow) {
        console.log(`[AFK] Sent enter fbID=${TARGET_FB_ID} (was in ${initSnap.fbId})`);
      }

      while (Date.now() - startMs < maxMs) {
        await page.waitForTimeout(REENTER_CHECK_MS);
        if (Date.now() - startMs >= maxMs) break;

        if (kickedMsg) {
          console.warn(`[WARN] Dialog/Kick detected: ${kickedMsg}`);
          if (STOP_ON_KICK) return;
          break;
        }

        const snap = await ensureIn56172(gameFrame).catch((e) => ({ err: String(e) }));
        if (snap.err || snap.disconnected) {
          console.warn(`[WARN] Connection lost (${snap.err || "socket disconnected"}), reconnecting in 15s...`);
          break;
        }

        if (snap.enteredNow) {
          console.log(`[AFK] Sent enter fbID=${TARGET_FB_ID} (was in ${snap.fbId})`);
        }

        const now = Date.now();
        if (now - lastLogAt >= STATUS_LOG_MS) {
          lastLogAt = now;
          const elapsedMin = Math.max(0.1, (now - sessionBootAt) / 60000);
          const gained = snap.lf - startLf;
          const perMin = gained / elapsedMin;
          console.log(
            `[STAT ${elapsedMin.toFixed(1)}m] Map=${snap.fbId} | 灵符=${fmtNum(snap.lf)} (+${fmtNum(gained)}, ~${fmtNum(perMin)}/phút)`
          );
        }
      }
    } catch (err) {
      console.error(`[ERROR] Session error:`, err?.message || err);
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
        browser = null;
      }
    }

    if (Date.now() - startMs < maxMs) {
      await new Promise((r) => setTimeout(r, 15000));
    }
  }

  console.log(`[EXIT] Reached max duration (${DURATION_MIN}m). Exiting cleanly.`);
}

runSession().catch((e) => {
  console.error(e);
  process.exit(1);
});
