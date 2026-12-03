// Typed client for the DeveloperTangan backend (same endpoints as frontend/api.js). Vite proxies /api to :8000.

export type Tier = 1 | 2 | 3

export interface Evidence {
  source: string
  label: string
  url: string
  snippet: string
  note: string
  kind: string
}
export interface Skill {
  name: string
  tier: Tier
  requirement: string
  coverage: string
  next_steps: string[]
  evidence: Evidence[]
}
export interface Project {
  title: string
  tags: string[]
  duration: string
  description: string
  steps: string[]
  proof?: string
}
export interface Resource {
  title: string
  type: string
  description: string
  duration: string
}
export interface Job {
  title: string
  company: string
  location: string
  salary: string
  tier: Tier
  description: string
  url: string
  highlights?: { title: string; items: string[] }[]
  schedule?: string
  posted?: string
  via?: string
  remote?: boolean
}
export interface AssessmentResult {
  title: string
  niche: string
  seniority: "entry" | "mid" | "senior"
  skills: Skill[]
  projects: Project[]
  resources: Resource[]
  jobs: Job[]
}
export interface Stage {
  key: string
  label: string
  state: "pending" | "active" | "done" | string
}
export interface AnalysisStatus {
  status: "queued" | "running" | "done" | "error"
  stage: string
  stage_label: string
  stages: Stage[]
  warnings: string[]
  error: string | null
  result: AssessmentResult | null
}
export interface Platform {
  name: string
  host: string
}
export interface RetiredPlatform {
  name: string
  hosts: string[]
  message: string
}
export interface EventItem {
  id: string
  title: string
  niche: string
  type: string
  date: string
  state: string
  price?: string
  description: string
  status: string
}
export interface StaticData {
  platforms: Platform[]
  retired_platforms: RetiredPlatform[]
  states: string[]
  sample: { profiles: string; job: string }
  events: EventItem[]
}

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.detail || `Request failed (${response.status})`)
  return body as T
}

export const api = {
  getStatic: () => fetch("/api/static").then((r) => json<StaticData>(r)),
  startAnalysis: (form: FormData) =>
    fetch("/api/analyze", { method: "POST", body: form }).then((r) => json<{ id: string }>(r)),
  async pollAnalysis(id: string, onProgress: (status: AnalysisStatus) => void): Promise<AnalysisStatus> {
    for (;;) {
      const status = await fetch(`/api/analyze/${id}`).then((r) => json<AnalysisStatus>(r))
      onProgress(status)
      if (status.status === "done") return status
      if (status.status === "error") throw new Error(status.error || "The analysis failed.")
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
  },
}
