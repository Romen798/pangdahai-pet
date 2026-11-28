/**
 * Host half of the 大肥鲈指挥官 bundle.
 *
 * 三条命令 + 一个局域网 HTTP 接口，全部走 ctx.llm.stream()：
 *   /feilu <text>   — 并行问多个模型，汇总
 *   /feilu-models   — 列出配置路由 + 运行时真实 provider
 *   GET  /feilu/health — 探活
 *   POST /feilu/ask    — 单模型问答，供桌宠（Electron）调用
 *
 * HTTP 接口是给「不在 DSH 里的桌宠进程」用的：那台机器没有 DSH、没有 Key，
 * 只能通过局域网把话转给这里，由这里调模型。
 */

import http from 'node:http'

export const inject = ['llm', 'commands']

const DEFAULT_PERSONA =
  '你是「大肥鲈」，一只住在用户桌面上的 DeepSeek 小鱼宠物。说话简短、软萌，回答要直接有用。'

const DEFAULT_MAX_TOKENS = 1200
const DEFAULT_ASK_MAX_TOKENS = 260
const DEFAULT_PORT = 7451
const MAX_BODY_BYTES = 64 * 1024
const PLUGIN_VERSION = '0.2.0'

function normalizeRoutes(config) {
  const raw = Array.isArray(config?.routes) ? config.routes : []
  const routes = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const { provider, model } = item
    if (typeof provider !== 'string' || provider === '') continue
    if (typeof model !== 'string' || model === '') continue
    const label =
      typeof item.label === 'string' && item.label !== '' ? item.label : `${provider}/${model}`
    routes.push({ provider, model, label })
  }
  return routes
}

function normalizeRoute(item) {
  if (!item || typeof item !== 'object') return null
  const { provider, model } = item
  if (typeof provider !== 'string' || provider === '') return null
  if (typeof model !== 'string' || model === '') return null
  const label = typeof item.label === 'string' && item.label !== '' ? item.label : `${provider}/${model}`
  return { provider, model, label }
}

/*
 * 分片形状兼容层。
 * 文档写的是 kind，但实测 DSH 运行时的 StreamChunk 用的是 type（{type,index,text}）。
 * 两个都认，避免某个 adapter 换字段就整体失效。
 */
function chunkTag(chunk) {
  if (!chunk || typeof chunk !== 'object') return null
  if (typeof chunk.kind === 'string') return chunk.kind
  if (typeof chunk.type === 'string') return chunk.type
  return null
}

function textOf(chunk) {
  if (!chunk || typeof chunk !== 'object') return ''
  const tag = chunkTag(chunk)
  if (tag === 'text-delta') return typeof chunk.text === 'string' ? chunk.text : ''
  if (tag === null) return typeof chunk.text === 'string' ? chunk.text : ''
  return ''
}

function failureOf(chunk) {
  if (!chunk || typeof chunk !== 'object') return undefined
  if (chunk.failure && typeof chunk.failure === 'object') return chunk.failure
  const tag = chunkTag(chunk)
  if (tag === 'error' || tag === 'aborted') return chunk.failure ?? chunk
  const terminal = chunk.finish ?? chunk.result
  if (terminal && typeof terminal === 'object') {
    if (terminal.failure && typeof terminal.failure === 'object') return terminal.failure
    const t2 = chunkTag(terminal)
    if (t2 === 'error' || t2 === 'aborted') return terminal
  }
  return undefined
}

function failureText(failure) {
  if (!failure) return '未知错误'
  const code = typeof failure.code === 'string' ? failure.code : 'ERROR'
  const message =
    typeof failure.message === 'string' && failure.message !== '' ? failure.message : ''
  return message === '' ? code : `${code}: ${message}`
}

/**
 * 调一次模型，返回结构化结果。
 * 不抛异常——所有失败都收敛成 { ok:false, error, message }，调用方好判断。
 */
async function callRoute(llm, route, prompt, maxTokens, signal, debug) {
  const parts = []
  let failure
  let chunks = 0
  let kinds = []
  try {
    for await (const chunk of llm.stream({
      provider: route.provider,
      model: route.model,
      maxTokens,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    })) {
      chunks += 1
      if (debug && kinds.length < 40) {
        // 只记形状，不记全文，避免把敏感内容写盘
        kinds.push({
          kind: chunk?.kind ?? null,
          type: typeof chunk?.type === 'string' ? chunk.type : null,
          keys: chunk && typeof chunk === 'object' ? Object.keys(chunk).slice(0, 8) : [],
          textLen: typeof chunk?.text === 'string' ? chunk.text.length : 0,
          deltaLen: typeof chunk?.delta === 'string' ? chunk.delta.length : 0,
        })
      }
      // abort 要在这里立刻生效：for await 会一直等下一个 chunk，光靠 AbortController 推不动
      if (signal?.aborted) {
        failure = { code: 'ABORTED', message: '请求已取消' }
        break
      }
      const piece = textOf(chunk)
      if (piece !== '') parts.push(piece)
      const seen = failureOf(chunk)
      if (seen !== undefined) failure = seen
    }
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, error: 'ABORTED', message: '请求已取消', label: route.label, chunks }
    }
    failure = { code: 'THROWN', message: error instanceof Error ? error.message : String(error) }
  }
  if (failure && failure.code === 'ABORTED') {
    return { ok: false, error: 'ABORTED', message: '请求已取消', label: route.label, chunks, kinds: debug ? kinds : undefined }
  }
  const text = parts.join('').trim()
  if (text !== '') return { ok: true, text, label: route.label, chunks }
  if (failure === undefined) {
    return {
      ok: false,
      label: route.label,
      error: 'EMPTY',
      message: `模型没有返回可见文本（收到 ${chunks} 个 chunk）`,
      chunks,
      kinds: debug ? kinds : undefined,
    }
  }
  const code = typeof failure.code === 'string' ? failure.code : 'ERROR'
  return { ok: false, error: code, message: failureText(failure), label: route.label, chunks, kinds: debug ? kinds : undefined }
}

function buildPrompt(persona, question) {
  const head = typeof persona === 'string' && persona !== '' ? persona : DEFAULT_PERSONA
  return `${head}\n\n用户对你说：${question}`
}

function renderAnswers(results) {
  if (results.length === 1) return results[0].text
  return results
    .map((result) => {
      const body = result.ok ? result.text : `（没答上来：${result.text}）`
      return `【${result.label}】\n${body}`
    })
    .join('\n\n')
}

/* ---------------- HTTP 工具 ---------------- */

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    // 桌宠用主进程 http 请求，其实不需要 CORS；留着方便浏览器里直接试
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('body too large'), { code: 'BODY_TOO_LARGE' }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function parseJson(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return {}
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function apply(ctx, config) {
  const llm = ctx.llm
  const commands = ctx.commands

  const persona = typeof config?.persona === 'string' ? config.persona : DEFAULT_PERSONA
  const maxTokens =
    typeof config?.maxTokens === 'number' && config.maxTokens > 0
      ? config.maxTokens
      : DEFAULT_MAX_TOKENS

  /* ---------------- 命令 ---------------- */

  if (llm && commands) {
    ctx.effect(() =>
      commands.register({
        name: 'feilu',
        description: '跟大肥鲈说一句话，让她把问题并行派给已配置的多个模型',
        input: { hint: '<要问大肥鲈的话>' },
        handler: async ({ rawInput }) => {
          const question = typeof rawInput === 'string' ? rawInput.trim() : ''
          if (question === '') {
            return { kind: 'error', text: '要对大肥鲈说什么？例如 /feilu 帮我起三个标题' }
          }
          const routes = normalizeRoutes(config)
          if (routes.length === 0) {
            return {
              kind: 'error',
              text: '还没有配置任何模型。打开插件管理 → 大肥鲈指挥官 → 配置，在 routes 里填 { provider, model, label }；用 /feilu-models 查看可用路由。',
            }
          }
          const prompt = buildPrompt(persona, question)
          const results = await Promise.all(routes.map((route) => callRoute(llm, route, prompt, maxTokens)))
          const answered = results.filter((result) => result.ok)
          if (answered.length === 0) {
            return {
              kind: 'error',
              text: `所有模型都没答上来：\n${results.map((r) => `${r.label} → ${r.message ?? r.text}`).join('\n')}`,
            }
          }
          return {
            kind: 'success',
            text: renderAnswers(
              results.map((r) => ({ ok: r.ok, label: r.label, text: r.ok ? r.text : r.message })),
            ),
          }
        },
      }),
    )

    ctx.effect(() =>
      commands.register({
        name: 'feilu-models',
        description: '列出当前 profile 里大肥鲈能调用的模型路由',
        handler: async () => {
          const routes = normalizeRoutes(config)
          const lines = []
          lines.push(
            routes.length === 0
              ? '配置里的 routes 是空的。'
              : `配置里的 routes（${routes.length} 条）：\n${routes
                  .map((r) => `· ${r.label} → ${r.provider}/${r.model}`)
                  .join('\n')}`,
          )
          try {
            const providers = await llm.listProviders()
            lines.push(`\n运行时已注册的 provider：\n${JSON.stringify(providers, null, 2)}`)
          } catch (error) {
            lines.push(
              `\n读取 provider 列表失败：${error instanceof Error ? error.message : String(error)}`,
            )
          }
          return { kind: 'success', text: lines.join('\n') }
        },
      }),
    )
  }

  /* ---------------- HTTP 接口（给桌宠用） ---------------- */

  const httpCfg = config?.http && typeof config.http === 'object' ? config.http : {}
  if (httpCfg.enabled === false) return
  if (!llm) return

  const port = Number.isInteger(httpCfg.port) && httpCfg.port > 0 ? httpCfg.port : DEFAULT_PORT
  const host = typeof httpCfg.host === 'string' && httpCfg.host !== '' ? httpCfg.host : '0.0.0.0'
  const askCfg = normalizeRoute(config?.ask) ?? normalizeRoute(normalizeRoutes(config)[0]) ?? null
  const askMaxTokens =
    typeof config?.ask?.maxTokens === 'number' && config.ask.maxTokens > 0
      ? config.ask.maxTokens
      : DEFAULT_ASK_MAX_TOKENS

  const server = http.createServer(async (req, res) => {
    const url = req.url ?? '/'
    const pathname = url.split('?')[0]

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      })
      res.end()
      return
    }

    // 探活：桌宠先用它判断"接口在不在"，再决定要不要显示对话入口
    if (req.method === 'GET' && pathname === '/feilu/health') {
      sendJson(res, 200, {
        ok: true,
        service: 'feilu-boss',
        version: PLUGIN_VERSION,
        routes: normalizeRoutes(config).map((r) => r.label),
        ask: askCfg ? `${askCfg.provider}/${askCfg.model}` : null,
        hasAskRoute: askCfg !== null,
      })
      return
    }

    if (req.method === 'POST' && pathname === '/feilu/ask') {
      if (!askCfg) {
        sendJson(res, 503, {
          ok: false,
          error: 'NO_ASK_ROUTE',
          message: '没有可用的模型路由。在插件配置里填 ask 或 routes[0]。',
        })
        return
      }

      let raw
      try {
        raw = await readBody(req)
      } catch (error) {
        sendJson(res, 413, {
          ok: false,
          error: error?.code ?? 'BODY_ERROR',
          message: '请求体过大或读取失败',
        })
        return
      }

      const payload = parseJson(raw)
      if (payload === null) {
        sendJson(res, 400, { ok: false, error: 'BAD_JSON', message: '请求体不是合法 JSON' })
        return
      }

      const text = typeof payload.text === 'string' ? payload.text.trim() : ''
      if (text === '') {
        sendJson(res, 400, { ok: false, error: 'EMPTY_TEXT', message: 'text 不能为空' })
        return
      }
      if (text.length > 4000) {
        sendJson(res, 400, { ok: false, error: 'TEXT_TOO_LONG', message: 'text 超过 4000 字' })
        return
      }

      const timeoutMs =
        Number.isFinite(payload.timeoutMs) && payload.timeoutMs > 0
          ? Math.min(payload.timeoutMs, 120000)
          : 20000

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      const startedAt = Date.now()
      const debug = httpCfg.debug === true || payload.debug === true

      try {
        const result = await callRoute(
          llm,
          askCfg,
          buildPrompt(persona, text),
          askMaxTokens,
          controller.signal,
          debug,
        )
        const elapsedMs = Date.now() - startedAt

        if (result.ok) {
          sendJson(res, 200, {
            ok: true,
            reply: result.text,
            model: result.label,
            elapsedMs,
            chunks: result.chunks,
          })
        } else if (result.error === 'ABORTED') {
          sendJson(res, 504, {
            ok: false,
            error: 'TIMEOUT',
            message: `超过 ${timeoutMs}ms 未完成`,
            elapsedMs,
            chunks: result.chunks,
          })
        } else {
          sendJson(res, 502, {
            ok: false,
            error: result.error,
            message: result.message,
            elapsedMs,
            chunks: result.chunks,
            ...(debug ? { kinds: result.kinds } : {}),
          })
        }
      } catch (error) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL',
          message: error instanceof Error ? error.message : String(error),
        })
      } finally {
        clearTimeout(timer)
      }
      return
    }

    sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: `没有这个接口：${pathname}` })
  })

  server.on('error', (error) => {
    const code = error && error.code ? error.code : 'UNKNOWN'
    console.warn(`[feilu-boss] HTTP 服务启动失败 (${code}):`, error?.message ?? error)
  })

  ctx.effect(() => {
    server.listen(port, host, () => {
      console.log(`[feilu-boss] HTTP 接口已监听 http://${host}:${port}/feilu/`)
    })
    return () => {
      try {
        server.close()
      } catch {
        /* 已关闭 */
      }
    }
  })
}
