import { DurableObject } from "cloudflare:workers";

const EASTMONEY_SEARCH_API = "https://np-tjxg-g.eastmoney.com/api/smart-tag/stock/v3/pw/search-code";
const EASTMONEY_QUOTE_API = "https://push2.eastmoney.com/api/qt/ulist.np/get";
const EASTMONEY_QUOTE_FALLBACK_API = "https://push2his.eastmoney.com/api/qt/ulist.np/get";
const VISIT_COUNTER_NAME = "site";

export class VisitorCounter extends DurableObject {
    async reserveReview(limit = 100) {
        const today = new Date().toISOString().slice(0, 10);
        return this.ctx.storage.transaction(async tx => {
            const state = await tx.get("ai-budget");
            const calls = state?.day === today ? state.calls : 0;
            if (calls >= limit) return false;
            await tx.put("ai-budget", { day: today, calls: calls + 1 });
            return true;
        });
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
        const result = await dispatchStockUpdate(controller.scheduledTime, env.STOCK_ACTIONS_TOKEN);
        console.log("stock schedule", result);
    },

    async fetch(request, env) {
        const url = new URL(request.url);

        if (url.pathname === "/internal/industry-cycle") return industryCycle(request,env);
        if (url.pathname === "/internal/dividend-selection") return reviewBatch(request, env, true);
        if (url.pathname === "/internal/dividend-review") return reviewBatch(request, env);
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
    const session = minute === 490 ? "resume" : minute === 960 ? "review" : [540, 550].includes(minute) ? "morning"
        : weekday && [690, 700].includes(minute) ? "noon"
        : weekday && [900, 910].includes(minute) ? "close" : null;
    if (!session) return "outside schedule";
    if (!token) throw new Error("Missing STOCK_ACTIONS_TOKEN");
    const workflow = ["review","resume"].includes(session) ? "daily-ai.yml" :
        session === "morning" ? "update-active-etf.yml" : "market-snapshots.yml";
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
        { resume:490, review: 960, morning: 540, noon: 690, close: 900 }[session] * 60000;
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

async function reasonWithGPT(env,input,max_output_tokens) {
    const effort="high";
    let result;
    try {
        result=await env.AI.run("@cf/openai/gpt-oss-120b",{input,reasoning:{effort},max_output_tokens});
    } catch(error) {
        const quota=/quota|neurons|rate limit|daily limit|429/i.test(String(error));
        return new Response(quota?"Quota exceeded":"Inference unavailable",{status:quota?429:503});
    }
    const text=result.output?.find(x=>x.type==="message")?.content?.find(x=>x.type==="output_text")?.text
        ?? result.choices?.[0]?.message?.content ?? result.response;
    if(typeof text!=='string'||result.choices?.[0]?.finish_reason==='length'||result.status==="incomplete"||!text)return new Response("Incomplete analysis",{status:502});
    return Response.json({text,effort,neurons:result.usage?.neurons??null,model:"@cf/openai/gpt-oss-120b"},{headers:{"Cache-Control":"no-store"}});
}

async function industryCycle(request,env) {
    if (request.method!=="POST" || !env.REVIEW_KEY ||
        request.headers.get("Authorization")!=="Bearer "+env.REVIEW_KEY) return new Response("Forbidden",{status:403});
    const rows=await request.json();
    if(!Array.isArray(rows)||!rows.length||rows.length>8||rows.some(r=>!Array.isArray(r)||r.length!==40||
        !/^[\p{L}\p{N} ·*&-]{1,58}$/u.test(r[0])||
        r.slice(1).some((v,i)=>!Number.isFinite(v)&&!(i>=35&&v===null))))return new Response("Invalid panel",{status:400});
    if(!await env.VISIT_COUNTER.getByName("industry-limit").reserveReview(36))return new Response("Daily limit",{status:429});
    const bands=new Set(rows.map(r=>r[1]<=40?"A、B、X":r[1]<=60?"C、X":"X"));
    const content=[
        "你是行业研究员，逐行独立判断申万二级行业的盈利周期。近10年同期净利率中位数与近8期累计财报同比序列均按从旧到新排列。利润、现金流同比用上年绝对值作分母，注意低基数。毛利率和净利率变动单位为百分点，其余为百分比。?缺失。",
        "仅从每行允许标签中选择。A低位开始回升，B低位逐渐企稳，C中位持续改善，X其他。要综合最近数期盈利、营收、现金流、库存、资本开支。金融业不依赖库存。A要有明确回升，B有止跌企稳证据，C有持续改善。仍下滑、单期反弹缺乏印证、高位、疑似长期衰退、证据不足判X。不能虚构外部信息。",
        ...rows.map((r,i)=>[i+1,r[0],"最新净利率同比变动"+r[19]+"个百分点，最新收入同比"+r[27]+"%，最新利润同比"+r[35]+"%","位置"+r[1]+"%","允许"+(r[1]<=40?"A/B/X":r[1]<=60?"C/X":"X"),"净利率"+r.slice(2,12),"净利率同比变化"+r.slice(12,20),"营收同比"+r.slice(20,28),"利润同比"+r.slice(28,36),"毛利率变动/库存/资本开支/经营现金流同比"+r.slice(36).map(v=>v??"?")].join(" ")),
        "每个行业独立判断，净利率和利润同比仍明显下滑不能选企稳。回升需最新净利率同比变动和利润同比均为正，持续改善需这两项连续两期为正。企稳要求最新净利率同比变化至少-0.5个百分点且较前期下降不超过0.2个百分点，利润同比不低于-5%。给每个判断选最重要的两项证据代号：L位置 M净利率变化 R营收 P利润 G毛利率 I库存 K资本开支 F经营现金流。逐行输出 编号|字母|两个证据代号 如 1|A|MP ，不加说明，编号从1开始。",
        bands.size===1?"本批行业仅可使用标签 "+[...bands][0]+"，其他标签全部禁止。":"每行只可从该行所列允许标签中选择。"
    ].join("\n");
    return reasonWithGPT(env,content,12000);
}

async function reviewBatch(request, env, select = false) {
    if (request.method !== "POST" || !env.REVIEW_KEY ||
        request.headers.get("Authorization") !== "Bearer " + env.REVIEW_KEY) {
        return new Response("Forbidden", {status:403});
    }
    const records = await request.json();
    if (!Array.isArray(records) || !records.length || records.length > (select ? 128 : 20) ||
        records.some(r => !Array.isArray(r) || r.length !== 26 || !/^\d{6}$/.test(r[0]) ||
            !/^[\p{L}\p{N} ·*&-]{1,58}$/u.test(r[1]) ||
            r.slice(2).some(x => x !== null && !Number.isFinite(x)))) {
        return new Response("Invalid review batch", {status:400});
    }
    const lines = records.map(r => r.map(x => x ?? "?").join(",")).join("\n");
    if (new TextEncoder().encode(lines).length > (select ? 40000 : 6600)) return new Response("Batch too large", {status:413});
    if (!await env.VISIT_COUNTER.getByName(select ? "selection-limit" : "review-limit").reserveReview(select ? 24 : 100)) {
        return new Response("Daily limit", {status:429});
    }
    const instructions = [
        "逐行给长期分红成长研究者提出一个值得读年报核实的问题。每行只输出六位代码|一个具体的中文问句，严格按输入顺序。每句限28字，不写数字、标题或买卖建议。核实现金流能否覆盖分红，禁止反向表述。避免根据行业猜测具体产品，避免重复套话。例如：油轮运价回落后，自由现金流还能覆盖分红吗？",
        "依据三年支付率、增长与现金覆盖判断持续性；关注利润下降、高派息、周期和估值陷阱。银行保险不用净现比和负债率，提示核查资本或资产质量。",
        "行业增速只代表全市场同业近期景气，营收排名不代表市场份额，估值低分位不等于低估。不能推断未来增长或虚构数据。不要在问题中断言数据变化，改用条件句。?为缺失。",
        "顺序：代码|行业及公司名|股息率%|连续三个年度支付率%（三列从旧到新）|两年营收复合增速%|两年归母利润复合增速%|最新营收同比%|最新归母同比%|净现比|资产负债率%|动态PE|PB|PE历史分位|PB历史分位|全市场同业营收增速中位数%|全市场营收名次|同行样本数|金融股标记|累计ROE%|对应财报ROE下限%(一季2.5,半年5,三季7.5,年报10)|毛利率%|净利率%|周期信号(0排除,1低位开始回升,2低位逐渐企稳,3中位持续改善)|行业净利率十年区间位置%",
        lines,
        "数据结束。只输出" + records.length + "行，每行格式为：股票代码|针对该企业分红可持续性的研究问题？不要复述数据。禁止假定所有企业都高派息。"
    ];
    const prompt = select ? [
        "仅列值得长期跟踪的分红成长股，不限制总数和每个行业的数量，宁缺毋滥。仅允许周期信号1、2、3，依次优先，排除疑似结构性衰退、核心竞争力恶化及依赖举债或资产出售分红，证据不足不可推断行业前景，谨防周期顶部和利润虚高造成的低PE。短期下滑和复合增长为负均可接受。按对应财报门槛比较ROE，综合行业前景、同行营收地位、分红持续性、长期成长、财务和估值，金融股可入选，不因缺少毛利率扣分。只输出入选的六位代码，每行一个，优先级从高到低，不要备选、解释或序号。无合适公司时仅输出 NONE。?表示缺失。",
        instructions[3].replaceAll("|",","), lines,
        "以上是候选数据。现在仅输出你选中的六位股票代码，每行单独一个。不要重复表格、名称或原始数据。符合条件的全部列出。没有符合研究目标的只输出 NONE。"
    ].join("\n") : instructions.join("\n");
    if(select){
        return reasonWithGPT(env,prompt+"\n仅输出六位代码，每行一个，或 NONE。",12000);
    }
    const result = await env.AI.run("@cf/zai-org/glm-4.7-flash", {
        messages:[{role:"user",content:prompt}],max_tokens:920,temperature:0.35,
        chat_template_kwargs:{enable_thinking:false}
    });
    const text = result.choices?.[0]?.message?.content ?? result.response;
    if (typeof text !== "string") return new Response("Empty AI output", {status:502});
    return Response.json({text,neurons:result.usage?.neurons ?? null}, {headers:{"Cache-Control":"no-store"}});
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
