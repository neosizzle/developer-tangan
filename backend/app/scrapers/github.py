import asyncio

from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, get_json, path_parts

API = "https://api.github.com"
MAX_REPOS = 8
README_CHARS = 5000


class GitHubScraper:
    name = "GitHub"
    hosts = ("github.com",)

    def _headers(self, ctx: ScrapeContext, accept: str = "application/vnd.github+json") -> dict[str, str]:
        headers = {"Accept": accept, "X-GitHub-Api-Version": "2022-11-28"}
        if ctx.settings.github_token:
            headers["Authorization"] = f"Bearer {ctx.settings.github_token}"
        return headers

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        parts = path_parts(url)
        if not parts:
            raise ScrapeError("GitHub link has no username")
        user = parts[0]
        if len(parts) >= 2:  # a single repository link
            repo = await get_json(ctx, f"{API}/repos/{user}/{parts[1]}", headers=self._headers(ctx))
            return [await self._repo_document(repo, ctx)]

        profile, repos = await asyncio.gather(
            get_json(ctx, f"{API}/users/{user}", headers=self._headers(ctx)),
            get_json(
                ctx,
                f"{API}/users/{user}/repos",
                params={"sort": "pushed", "per_page": 50, "type": "owner"},
                headers=self._headers(ctx),
            ),
        )
        own = [repo for repo in repos if not repo.get("fork") and not repo.get("archived")]
        own.sort(key=lambda repo: (repo.get("stargazers_count", 0), repo.get("pushed_at") or ""), reverse=True)
        repo_docs = await asyncio.gather(*(self._repo_document(repo, ctx) for repo in own[:MAX_REPOS]))

        summary = [
            f"GitHub user {profile.get('login')} ({profile.get('name') or 'no display name'}).",
            f"Bio: {profile.get('bio') or '-'}. Company: {profile.get('company') or '-'}. "
            f"Location: {profile.get('location') or '-'}.",
            f"{profile.get('public_repos', 0)} public repositories, {profile.get('followers', 0)} followers.",
            "Repositories: " + ", ".join(f"{r['name']} ({r.get('language') or 'n/a'})" for r in own[:30]),
        ]
        profile_doc = Document(
            source=self.name,
            kind="profile",
            url=profile.get("html_url", url),
            title=f"github.com/{user}",
            text="\n".join(summary),
        )
        return [profile_doc, *repo_docs]

    async def _repo_document(self, repo: dict, ctx: ScrapeContext) -> Document:
        full_name = repo["full_name"]
        languages, readme = await asyncio.gather(
            self._safe_json(ctx, f"{API}/repos/{full_name}/languages"),
            self._readme(ctx, full_name),
        )
        lines = [
            f"Repository {full_name}: {repo.get('description') or 'no description'}",
            f"Primary language: {repo.get('language') or 'n/a'}. "
            f"Languages: {', '.join((languages or {}).keys()) or 'n/a'}.",
            f"Topics: {', '.join(repo.get('topics') or []) or 'none'}. Stars: {repo.get('stargazers_count', 0)}. "
            f"Last push: {repo.get('pushed_at') or 'unknown'}.",
        ]
        if readme:
            lines.append("README:\n" + clip(readme, README_CHARS))
        return Document(source=self.name, kind="repo", url=repo["html_url"], title=repo["name"], text="\n".join(lines))

    async def _safe_json(self, ctx: ScrapeContext, url: str) -> dict | None:
        try:
            response = await ctx.client.get(url, headers=self._headers(ctx))
            return response.json() if response.status_code == 200 else None
        except Exception:
            return None

    async def _readme(self, ctx: ScrapeContext, full_name: str) -> str:
        try:
            response = await ctx.client.get(
                f"{API}/repos/{full_name}/readme", headers=self._headers(ctx, "application/vnd.github.raw+json")
            )
            return response.text if response.status_code == 200 else ""
        except Exception:
            return ""
