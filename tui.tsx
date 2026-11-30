import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"

type Context = ReturnType<typeof usePlugin>
type Reasoning = { type: "reasoning"; text: string }
type Model = { providerID: string; id: string; variant?: string }

const INTERVAL_MS = 45000
const COOLDOWN_MS = 2 * 60 * 1000
const MAX_CHARS = 600
const MAX_PARTS = 3
const HELPER_TITLE = "summary"
const DEFAULT_MODEL: Model = { providerID: "opencode", id: "big-pickle" }
const PROMPT =
  "Summarize what this coding agent is doing right now in one short sentence, at most 12 words. Plain text. No quotes, no markdown, no preamble."

const cache = new Map<string, { summary: string; excerpt: string }>()
let cooldownUntil = 0
let helper: { id: string; model: Model } | undefined
let lastError = ""

function isReasoning(part: { type: string; text?: string }): part is Reasoning {
  return part.type === "reasoning" && (part.text?.trim().length ?? 0) > 0
}

function parseModel(value: unknown): Model | undefined {
  if (typeof value === "string") {
    const slash = value.indexOf("/")
    if (slash <= 0 || slash === value.length - 1) return undefined
    return { providerID: value.slice(0, slash), id: value.slice(slash + 1) }
  }
  if (typeof value !== "object" || value === null) return undefined
  if (!("providerID" in value) || !("id" in value)) return undefined
  if (typeof value.providerID !== "string" || typeof value.id !== "string") return undefined
  const variant = "variant" in value && typeof value.variant === "string" ? value.variant : undefined
  return { providerID: value.providerID, id: value.id, ...(variant ? { variant } : {}) }
}

function reason(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 160)
}

function clean(text: string) {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[`"'*_]+|[`"'*_]+$/g, "")
    .trim()
    .slice(0, 180)
}

function sameModel(a: Model, b: Model) {
  return a.providerID === b.providerID && a.id === b.id && (a.variant ?? "default") === (b.variant ?? "default")
}

async function ensureHelper(context: Context, model: Model) {
  if (helper && sameModel(helper.model, model)) return helper.id
  if (cooldownUntil > Date.now()) return undefined
  const sessions = await context.client.session.list().catch(() => undefined)
  const existing = sessions?.data.find(
    (session) =>
      session.metadata?.summary === true &&
      session.model !== undefined &&
      sameModel(
        { providerID: session.model.providerID, id: session.model.id, variant: session.model.variant },
        model,
      ),
  )
  if (existing) {
    helper = { id: existing.id, model }
    return helper.id
  }
  try {
    const location = context.location ?? context.data.location.default()
    const session = await context.client.session.create({
      title: HELPER_TITLE,
      model,
      metadata: { summary: true },
      location: { directory: location.directory },
    })
    helper = { id: session.id, model }
    return helper.id
  } catch (error) {
    lastError = reason(error)
    cooldownUntil = Date.now() + COOLDOWN_MS
    return undefined
  }
}

function Summary(props: { context: Context; sessionID: string; model: Model }) {
  const context = props.context
  const [summary, setSummary] = createSignal("")
  const [failed, setFailed] = createSignal(false)
  let busy = false
  let focused = true
  let lastExcerpt = ""
  let generation = 0

  const running = createMemo(() => context.data.session.status(props.sessionID) === "running")

  const excerpt = createMemo(() =>
    (context.data.session.message.list(props.sessionID) ?? [])
      .filter((message) => message.type === "assistant")
      .flatMap((message) => message.content.filter(isReasoning))
      .slice(-MAX_PARTS)
      .map((part) => part.text)
      .join("\n\n")
      .slice(-MAX_CHARS),
  )

  async function refresh() {
    const text = excerpt()
    if (!focused || !text || text === lastExcerpt || busy) return
    const current = ++generation
    busy = true
    try {
      const sessionID = await ensureHelper(context, props.model)
      if (current !== generation) return
      if (!sessionID) {
        setFailed(true)
        return
      }
      const result = await context.client.session.generate({
        sessionID,
        prompt: `${PROMPT}\n\n${text}`,
      })
      if (current !== generation) return
      const next = clean(result.text)
      if (!next) {
        lastError = "empty summary"
        setFailed(true)
        return
      }
      lastExcerpt = text
      cache.set(props.sessionID, { summary: next, excerpt: text })
      setSummary(next)
      lastError = ""
      setFailed(false)
    } catch (error) {
      lastError = reason(error)
      helper = undefined
      cooldownUntil = Date.now() + COOLDOWN_MS
      setFailed(true)
    } finally {
      busy = false
    }
  }

  function loadSession(sessionID: string) {
    generation++
    setFailed(false)
    const saved = cache.get(sessionID)
    setSummary(saved?.summary ?? "")
    lastExcerpt = saved?.excerpt ?? ""
    return setTimeout(() => void refresh(), 2000)
  }

  onMount(() => {
    const timer = setInterval(() => void refresh(), INTERVAL_MS)
    const initial = loadSession(props.sessionID)
    const onFocus = () => {
      focused = true
      void refresh()
    }
    const onBlur = () => {
      focused = false
    }
    context.renderer.on("focus", onFocus)
    context.renderer.on("blur", onBlur)
    onCleanup(() => {
      clearInterval(timer)
      clearTimeout(initial)
      context.renderer.off("focus", onFocus)
      context.renderer.off("blur", onBlur)
      generation++
    })
  })

  createEffect(
    on(
      () => props.sessionID,
      () => {
        const initial = loadSession(props.sessionID)
        onCleanup(() => clearTimeout(initial))
      },
      { defer: true },
    ),
  )

  return (
    <box flexDirection="column" flexShrink={0}>
      <text>
        <b>Summary</b>
        {running() ? <span style={{ fg: context.theme.text.feedback.success.base }}> live</span> : null}
      </text>
      <text height={3} wrapMode="word" fg={summary() ? context.theme.text.base : context.theme.text.muted}>
        {summary() || (failed() ? lastError || "summary model unavailable" : "")}
      </text>
    </box>
  )
}

export default Plugin.define({
  id: "summary",
  setup(context) {
    const model = parseModel(context.options.model) ?? DEFAULT_MODEL
    context.ui.slot({
      append: "sidebar.footer",
      render: ({ sessionID }) => <Summary context={context} sessionID={sessionID} model={model} />,
    })
  },
})
