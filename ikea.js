/**
 * 宜家家居 · 每日签到（Quantumult X）
 * 
 * 抓取：打开宜家 App → 我的 → 会员中心 → 可用积分 → 签到赚积分
 * 签到：cron 定时自动签到
 * 
 * ===== Quantumult X =====
 * [MITM]
 * hostname = bff.app.ikea.cn
 * [rewrite_local]
 * ^https:\/\/bff\.app\.ikea\.cn\/.* url script-request-header https://你的脚本地址/ikea.js
 * [task_local]
 * 17 7 * * * https://你的脚本地址/ikea.js, tag=宜家签到, img-url=https://www.ikea.com/favicon.ico, enabled=true
 */

const $ = new Env('宜家签到');

const BFF_BASE = "https://bff.app.ikea.cn";
const ACTIVITY_NAME = "FAMILY_MEMBER_DAILY_SIGN_IN";
const ZIP_CODE = "100012";

const TOKEN_KEY = "ikea_token";

// 获取 Cookie
if (typeof $request !== "undefined") {
    GetCookie();
    $.done();
} else {
    main().finally(() => $.done());
}

async function main() {
    const token = $.getdata(TOKEN_KEY);
    if (!token) {
        $.msg($.name, "", "❌ 未获取到 Token，请先打开宜家 App 进入签到页面抓取");
        return;
    }

    $.log("开始执行宜家签到...");

    try {
        const partyUid = getPartyUid(token);
        const { actId, gameplayId } = await getActivityInfo(token);
        const signedToday = await checkSignedToday(token, actId);

        let resultMsg = "";
        if (signedToday) {
            resultMsg = "今日已签到 👌";
        } else {
            const ok = await doSignIn(token, partyUid, actId, gameplayId);
            resultMsg = ok ? "签到成功 🎉" : "签到失败";
        }

        const points = await getPoints(token);
        const msg = `${resultMsg}\n💰 积分：${points ?? "未知"}`;
        $.msg($.name, "", msg);
        $.log(msg);
    } catch (e) {
        $.msg($.name, "", `执行异常：${e.message || e}`);
        $.logErr(e);
    }
}

function GetCookie() {
    const headers = $request.headers || {};
    const auth = headers["Authorization"] || headers["authorization"];
    if (!auth || !auth.toLowerCase().startsWith("bearer ")) return;

    const newToken = auth.replace(/^Bearer\s+/i, "").trim();
    if (!newToken || newToken.length < 20) return;

    const oldToken = $.getdata(TOKEN_KEY);
    if (oldToken === newToken) {
        // Token 没变，静默跳过，不再推送通知
        return;
    }

    $.setdata(newToken, TOKEN_KEY);
    $.msg($.name, "", "✅ Token 获取成功");
    $.log("Token 已更新并保存");
}

function getPartyUid(token) {
    try {
        const parts = token.split(".");
        if (parts.length < 2) return "default-key";
        let payload = parts[1];
        payload += "=".repeat((4 - payload.length % 4) % 4);
        const decoded = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
        return decoded.partyUID || decoded.user_id || decoded.sub || "default-key";
    } catch (e) {
        $.log(`解析 partyUID 失败：${e}`);
        return "default-key";
    }
}

function ikeaEncrypt(payload, key) {
    const dataStr = JSON.stringify(payload);
    const dataBytes = new TextEncoder().encode(dataStr);
    const keyBytes = new TextEncoder().encode(key);
    const encrypted = dataBytes.map((b, i) => b ^ keyBytes[i % keyBytes.length]);
    return btoa(String.fromCharCode(...encrypted));
}

async function request(options) {
    return new Promise((resolve, reject) => {
        const method = options.method || (options.body ? "POST" : "GET");
        const opt = {
            url: options.url,
            method,
            headers: options.headers || {},
            body: options.body,
            timeout: 15000,
        };
        $task.fetch(opt).then(
            (resp) => {
                try {
                    resolve(JSON.parse(resp.body));
                } catch {
                    resolve(resp.body);
                }
            },
            (err) => reject(err)
        );
    });
}

async function getActivityInfo(token) {
    const url = `${BFF_BASE}/customer-bff/v3.0/activity?name=${ACTIVITY_NAME}&zipCode=${ZIP_CODE}`;
    const data = await request({
        url,
        headers: { Authorization: `Bearer ${token}`, "User-Agent": "IKEA/1.0" },
    });
    const act = data?.data || {};
    const actId = act.id || 10003;
    let gameplayId = 15;
    for (const g of act.gameplayList || []) {
        if (g.gameplayType === "DAILY_SIGN_IN") {
            gameplayId = g.id;
            break;
        }
    }
    return { actId, gameplayId };
}

async function checkSignedToday(token, activityId) {
    const url = `${BFF_BASE}/customer-bff/v3.0/activity/participants?activityId=${activityId}&zipCode=${ZIP_CODE}`;
    const data = await request({
        url,
        headers: { Authorization: `Bearer ${token}` },
    });
    const lastDate = data?.data?.properties?.lastSignInDate || "";
    const today = new Date().toISOString().slice(0, 10);
    return lastDate === today;
}

async function doSignIn(token, partyUid, activityId, gameplayId) {
    const url = `${BFF_BASE}/customer-bff/v3.0/activity/events`;
    const payload = {
        activityId,
        eventType: "DAILY_SIGN_IN",
        gameplayId,
    };
    const encryptData = ikeaEncrypt(payload, partyUid);
    const data = await request({
        url,
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({ encryptData }),
    });
    const code = String(data?.code || "");
    return code === "0" || code === "200" || code === "5147" || (data?.message || "").includes("已经签到");
}

async function getPoints(token) {
    const url = `${BFF_BASE}/customer-bff/point/benefit/summary`;
    const data = await request({
        url,
        headers: { Authorization: `Bearer ${token}` },
    });
    return data?.data?.availablePoints;
}

// ========== Env 框架（简化版，兼容 QX） ==========
function Env(name) {
    this.name = name;
    this.logs = [];
    this.isMute = false;
    this.logSeparator = "\n";
    this.startTime = new Date().getTime();
    Object.assign(this, {
        getdata: (key) => $prefs.valueForKey(key),
        setdata: (val, key) => $prefs.setValueForKey(val, key),
        msg: (title, subt, desc) => $notify(title, subt, desc),
        log: (msg) => console.log(msg),
        logErr: (e) => console.log(e),
        done: (val = {}) => $done(val)
    });
}
