import { DurableObject } from "cloudflare:workers";

const EASTMONEY_SEARCH_API = "https://np-tjxg-g.eastmoney.com/api/smart-tag/stock/v3/pw/search-code";
const EASTMONEY_QUOTE_API = "https://push2.eastmoney.com/api/qt/ulist.np/get";
const EASTMONEY_QUOTE_FALLBACK_API = "https://push2his.eastmoney.com/api/qt/ulist.np/get";
const VISIT_COUNTER_NAME = "site";

export class VisitorCounter extends DurableObject {
    // Separate named instance from the site counter. Share one in-flight lookup.
    async getCalendar(day) {
        if (this.pendingDay === day && this.pendingCalendar) return this.pendingCalendar;
        this.pendingDay = day;
        const lookup = (async () => {
            const saved = await this.ctx.storage.get("calendar");
            if (saved?.day === day) return saved;
            const result = await exchangeCalendar(day);
            result.checkedAt = new Date().toISOString();
            await this.ctx.storage.put("calendar", result);
            return result;
        })();
        this.pendingCalendar = lookup;
        try { return await lookup; }
        finally { if (this.pendingCalendar === lookup) this.pendingCalendar = null; }
    }

    async increment() {
        const storedValue = await this.ctx.storage.get("count");
        const currentValue = Number.isSafeInteger(storedValue) && storedValue >= 0 ? storedValue : 0;
        const nextValue = currentValue + 1;
        await this.ctx.storage.put("count", nextValue);
        return nextValue;
    }
}

export default {
    async scheduled(controller, env) {
        const result = await dispatchStockUpdate(controller.scheduledTime, env);
        console.log("stock schedule", result);
    },

    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname === "/internal/industry") return industryReview(request, env);

        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: corsHeaders() });
        }

        if (url.pathname === "/" || url.pathname === "") {
            return jsonResponse(
                {
                    ok: true,
                    routes: ["/api/stocks", "/api/quotes", "/api/visits", "/api/trading-calendar"],
                    note: "Use this Worker as the API base for the GitHub Pages frontend."
                },
                200
            );
        }

        if (url.pathname === "/api/trading-calendar") {
            if (request.method !== "GET") return methodNotAllowed(["GET"]);
            const day = new Date(Date.now()+8*3600000).toISOString().slice(0,10);
            try {
                return jsonResponse(await dailyCalendar(day, env));
            } catch {
                return jsonResponse({day,error:"Calendar unavailable"},503);
            }
        }

        if (url.pathname === "/api/stocks") {
            return proxySearch(request);
        }

        if (url.pathname === "/api/quotes") {
            return proxyQuotes(request);
        }

        if (url.pathname === "/api/visits") {
            return recordVisit(request, env);
        }

        return new Response("Not Found", {
            status: 404,
            headers: corsHeaders({ "Content-Type": "text/plain; charset=utf-8" })
        });
    }
};

// The SSE response is JS text. Read only the named scalars, never evaluate it.
async function exchangeCalendar(day) {
    const options = () => ({
        redirect:"manual", signal:AbortSignal.timeout(3500),
        cf:{cacheEverything:true,cacheTtlByStatus:{"200-299":300,"400-599":0}}
    });
    try {
        const res = await fetch("https://www.sse.com.cn/js/common/systemDate_global.js", options());
        if (!res.ok) throw Error("SSE HTTP " + res.status);
        const text = await res.text();
        const date = text.match(/\bvar\s+systemDate_global\s*=\s*["']([\d-]{10})["']/)?.[1];
        const flag = text.match(/\bvar\s+whetherTradeDate_global\s*=\s*(true|false)\b/)?.[1];
        const previous = text.match(/\bvar\s+lastTradeDate_global\s*=\s*["'](\d{4}-\d\d-\d\d)["']/)?.[1];
        if (date === day && flag && previous < day && Date.parse(day)-Date.parse(previous)<=31*86400000) {
            return {day,trading:flag==="true",previous,source:"SSE"};
        }
    } catch { /* Cross-check against the Shenzhen monthly calendar below. */ }
    const month = day.slice(0,7);
    async function load(key) {
        const res = await fetch("https://www.szse.cn/api/report/exchange/onepersistenthour/monthList?month="+key,options());
        if (!res.ok) throw Error("SZSE HTTP " + res.status);
        const rows = (await res.json()).data;
        const count = new Date(Date.parse(key+"-01")+32*86400000);
        count.setUTCDate(0);
        if (!Array.isArray(rows) || rows.length!==count.getUTCDate() ||
            !rows.every((r,i)=>r.jyrq===key+"-"+String(i+1).padStart(2,"0") && ["0","1"].includes(String(r.jybz)))) {
            throw Error("Invalid monthly calendar");
        }
        return rows;
    }
    const rows = await load(month);
    const trading = String(rows.find(r=>r.jyrq===day).jybz)==="1";
    const prior = rows => rows.filter(r=>r.jyrq<day && String(r.jybz)==="1").at(-1)?.jyrq;
    const previous = prior(rows) || prior(await load(new Date(Date.parse(month+"-01")-86400000).toISOString().slice(0,7)));
    if (!previous) throw Error("Missing prior trading day");
    return {day,trading,previous,source:"SZSE"};
}

// 只允许 Cloudflare 定时事件调用。HTTP 路由没有 GitHub 写入能力。
async function dailyCalendar(day, env) {
    if (!env.VISIT_COUNTER) return exchangeCalendar(day);
    return env.VISIT_COUNTER.getByName("exchange-calendar").getCalendar(day);
}

async function dispatchStockUpdate(scheduledTime, env) {
    const token = env.STOCK_ACTIONS_TOKEN;
    const time = new Date(scheduledTime + 8 * 3600000);
    const day = time.toISOString().slice(0, 10);
    const minute = time.getUTCHours() * 60 + time.getUTCMinutes();
    if (minute === 480 || minute === 490) {
        const calendar = await dailyCalendar(day, env);
        return day + " calendar " + (calendar.trading ? "trading" : "closed");
    }
    const weekday = time.getUTCDay() % 6 !== 0;
    const session = [960, 970].includes(minute) ? "industry"
        : [540, 550].includes(minute) ? "morning"
        : weekday && [690, 700].includes(minute) ? "noon"
        : weekday && [900, 910].includes(minute) ? "close" : null;
    if (!session) return "outside schedule";
    if (!token) throw new Error("Missing STOCK_ACTIONS_TOKEN");
    if (session === "noon" || session === "close") {
        const calendar = await dailyCalendar(day, env).catch(()=>null);
        if (calendar && !calendar.trading) return day + " exchange closed";
    }
    const workflow = session === "industry" ? "industry.yml"
        : session === "morning" ? "update-active-etf.yml" : "market-snapshots.yml";
    const url = "https://api.github.com/repos/wanliyunyan/stock/actions/workflows/" + workflow;
    const headers = {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2026-03-10",
        "User-Agent": "stock-cloudflare-scheduler"
    };
    // The deployed Workers runtime rejects redirect: "error". Never forward the token on a redirect.
    const options = { headers, redirect: "manual", cache: "no-store" };
    const slot = day + "/" + session;
    const list = await fetch(url + "/runs?branch=main&per_page=10", options);
    if (!list.ok) throw new Error("GitHub run check HTTP " + list.status);
    const { workflow_runs: runs } = await list.json();
    // 主时间起已有记录（含排队、失败、取消）即算触发过。十分钟后仅补漏触发。
    const start = Date.parse(day + "T00:00:00+08:00") +
        { industry: 960, morning: 540, noon: 690, close: 900 }[session] * 60000;
    if (runs.some(run => Date.parse(run.created_at) >= start || run.status !== "completed")) {
        return slot + " already triggered";
    }
    // 即使检查和 GitHub 自带调度恰好重叠，工作流仍串行检查 main 上的文件。
    const response = await fetch(url + "/dispatches", {
        ...options, method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main", inputs: { check_slot: slot } })
    });
    if (!response.ok) throw new Error("GitHub dispatch HTTP " + response.status);
    const run = response.status === 204 ? {} : await response.json();
    return slot + " dispatched " + (run.workflow_run_id || run.id || "");
}

async function recordVisit(request, env) {
    if (request.method !== "GET") {
        return methodNotAllowed(["GET"]);
    }

    const counterNamespace = env && env.VISIT_COUNTER;
    if (!counterNamespace || typeof counterNamespace.getByName !== "function") {
        return jsonResponse({ ok: false, error: "Visit counter is not configured" }, 503);
    }

    try {
        const counter = counterNamespace.getByName(VISIT_COUNTER_NAME);
        if (!counter || typeof counter.increment !== "function") {
            return jsonResponse({ ok: false, error: "Visit counter is not configured" }, 503);
        }
        const count = await counter.increment();
        return jsonResponse({ ok: true, count }, 200);
    } catch (error) {
        return jsonResponse({ ok: false, error: cleanError(error) }, 502);
    }
}

async function proxySearch(request) {
    if (request.method !== "POST") {
        return methodNotAllowed(["POST"]);
    }

    try {
        const body = await request.text();
        if (!body) {
            return jsonResponse({ ok: false, error: "Missing request body" }, 400);
        }

        const upstream = await fetch(EASTMONEY_SEARCH_API, {
            method: "POST",
            cache: "no-store",
            headers: {
                Accept: "application/json, text/plain, */*",
                "Content-Type": "application/json;charset=UTF-8",
                Origin: "https://xuangu.eastmoney.com",
                Referer: "https://xuangu.eastmoney.com/"
            },
            body
        });

        return relay(upstream);
    } catch (error) {
        return jsonResponse({ ok: false, error: cleanError(error) }, 502);
    }
}

async function proxyQuotes(request) {
    if (request.method !== "GET") {
        return methodNotAllowed(["GET"]);
    }

    try {
        const incomingUrl = new URL(request.url);
        const upstream = await fetchFirstAvailableQuoteApi(incomingUrl.searchParams);
        return relay(upstream);
    } catch (error) {
        return jsonResponse({ ok: false, error: cleanError(error) }, 502);
    }
}

async function fetchFirstAvailableQuoteApi(searchParams) {
    const apis = [EASTMONEY_QUOTE_API, EASTMONEY_QUOTE_FALLBACK_API];
    let lastError = null;

    for (const api of apis) {
        try {
            const upstreamUrl = new URL(api);
            for (const [key, value] of searchParams.entries()) {
                upstreamUrl.searchParams.set(key, value);
            }
            upstreamUrl.searchParams.set("_", `${Date.now()}-${crypto.randomUUID()}`);

            const upstream = await fetch(upstreamUrl.toString(), {
                cache: "no-store",
                headers: {
                    Accept: "application/json, text/plain, */*",
                    Origin: "https://quote.eastmoney.com",
                    Referer: "https://quote.eastmoney.com/"
                }
            });
            if (upstream.ok) return upstream;
            lastError = new Error(`Quote upstream HTTP ${upstream.status}`);
        } catch (error) {
            lastError = error;
        }
    }

    throw lastError || new Error("Quote upstream unavailable");
}

async function relay(upstream) {
    const body = await upstream.text();
    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    return new Response(body, {
        status: upstream.status,
        headers: corsHeaders({
            "Content-Type": contentType,
            ...(upstream.headers.has("Retry-After") ? { "Retry-After": upstream.headers.get("Retry-After") } : {})
        })
    });
}

function methodNotAllowed(allowMethods) {
    return new Response("Method Not Allowed", {
        status: 405,
        headers: corsHeaders({
            Allow: allowMethods.join(", "),
            "Content-Type": "text/plain; charset=utf-8"
        })
    });
}

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data, null, 2), {
        status,
        headers: corsHeaders({
            "Content-Type": "application/json; charset=utf-8"
        })
    });
}

function corsHeaders(extra = {}) {
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "Accept, Content-Type, Origin, Referer, X-Requested-With",
        "Access-Control-Max-Age": "86400",
        "Access-Control-Expose-Headers": "Retry-After",
        "Cache-Control": "no-store",
        ...extra
    };
}

function cleanError(error) {
    const message = String(error && error.message ? error.message : error).replace(/\s+/g, " ");
    return message.slice(0, 160);
}

// Only the main-branch report workflow receives this independent credential.
async function industryReview(request, env) {
    if (request.method !== "POST" || !env.INDUSTRY_KEY ||
        request.headers.get("Authorization") !== "Bearer " + env.INDUSTRY_KEY) {
        return new Response("Forbidden", {status:403});
    }
    const {rows, limit, second} = await request.json();
    if (!Array.isArray(rows) || !rows.length || rows.length > 16 ||
        !rows.every(row => typeof row === "string" && row.length <= 650 && !/[\r\n]/.test(row)) ||
        !Number.isInteger(limit) || limit < 1500 || limit > 12500) {
        return new Response("Bad batch", {status:400});
    }
    const input = [
        "中国行业周期复核。每行独立，只按给定资料快速判断，不输出推理过程。不得预测、荐股、编造事件或因果。行业大类数据不能直接证明子行业反转。",
        second ? "独立反向核查。寻找能推翻初筛的证据，尤其是低基数、现金流背离、库存积压、样本太少、金融行业指标不适用等。给出最关键的反证或缺口。" : "优先核对盈利、需求和现金流方向是否一致。",
        "顺序为编号 行业 财报初筛 五年位置% 四个单季归母利润率同比差(百分点) 末季改善占比% 累计营收同比% 归母变动% 净利率同比差 毛利率同比差 存货同比% 资本开支同比% 经营净现金流同比% 长期指标和稳定性 程序核对 公开资料。?为缺失。稳定性为逐家剔除保持率，低于60%或样本不到十家要提示。关注长短周期背离。",
        "金融只核对加权ROE和归母利润等盈利变化，不以净利率判周期。银行另核净息差、不良和拨备。证券另核成交额、两融、投行。保险另核新业务价值、投资收益和综合成本率。不跨行业推断。缺少关键指标明确写不足。",
        "只输出每行 编号|支持/冲突/不足(选一，指是否支持财报信号)|最关键的依据与局限，中文短句，不写数字|下一项具体跟踪指标。信号不是反转确认，利润下降不等于亏损。",
        ...rows
    ].join("\n");
    let result;
    try {
        result = await env.AI.run("@cf/openai/gpt-oss-120b", {
            input, reasoning:{effort:"high"}, max_output_tokens:limit
        });
    } catch (e) {
        if (/4006|used up your daily free allocation/i.test(String(e))) {
            return new Response("Daily allocation exhausted", {status:429});
        }
        return new Response("Inference unavailable", {status:/rate limit|429/i.test(String(e)) ? 429 : 503});
    }
    const text = result.output?.filter(x=>x.type==="message")
        .flatMap(x=>x.content.filter(c=>c.type==="output_text").map(c=>c.text)).join("\n") ?? "";
    return Response.json({text, neurons:result.usage?.neurons, status:result.status},
        {headers:{"Cache-Control":"no-store"}});
}
