import { DurableObject } from "cloudflare:workers";

const EASTMONEY_SEARCH_API = "https://np-tjxg-g.eastmoney.com/api/smart-tag/stock/v3/pw/search-code";
const EASTMONEY_QUOTE_API = "https://push2.eastmoney.com/api/qt/ulist.np/get";
const EASTMONEY_QUOTE_FALLBACK_API = "https://push2his.eastmoney.com/api/qt/ulist.np/get";
const VISIT_COUNTER_NAME = "site";

export class VisitorCounter extends DurableObject {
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
        const result = await dispatchStockUpdate(controller.scheduledTime, env.STOCK_ACTIONS_TOKEN);
        console.log("stock schedule", result);
    },

    async fetch(request, env) {
        const url = new URL(request.url);

        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: corsHeaders() });
        }

        if (url.pathname === "/" || url.pathname === "") {
            return jsonResponse(
                {
                    ok: true,
                    routes: ["/api/stocks", "/api/quotes", "/api/visits"],
                    note: "Use this Worker as the API base for the GitHub Pages frontend."
                },
                200
            );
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

// 只允许 Cloudflare 定时事件调用。HTTP 路由没有 GitHub 写入能力。
async function dispatchStockUpdate(scheduledTime, token) {
    const time = new Date(scheduledTime + 8 * 3600000);
    const day = time.toISOString().slice(0, 10);
    const minute = time.getUTCHours() * 60 + time.getUTCMinutes();
    const weekday = time.getUTCDay() % 6 !== 0;
    const session = [540, 550].includes(minute) ? "morning"
        : weekday && [690, 700].includes(minute) ? "noon"
        : weekday && [900, 910].includes(minute) ? "close" : null;
    if (!session) return "outside schedule";
    if (!token) throw new Error("Missing STOCK_ACTIONS_TOKEN");
    const workflow = session === "morning" ? "update-active-etf.yml" : "market-snapshots.yml";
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
        { morning: 540, noon: 690, close: 900 }[session] * 60000;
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
