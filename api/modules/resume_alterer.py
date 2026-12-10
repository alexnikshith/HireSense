"""
Intelligent Resume Alteration & JD Tailoring Engine.
Replaces weak phrasal verbs cleanly without grammatical collisions, adds
domain-appropriate quantification placeholders/metrics, tailors bullets to a
target Job Description's missing keywords, and generates tailored summaries.
"""
import os
import re
import json
import httpx
from modules.nlp_engine import ALL_SKILLS, STRONG_VERBS, WEAK_VERBS

PHRASAL_REPLACEMENTS = [
    (r"^worked\s+on\s+([a-z]+ing)\b", "gerund"),
    (r"^worked\s+on\b", "Engineered"),
    (r"^worked\s+with\b", "Partnered with"),
    (r"^helped\s+(?:the\s+)?([a-z\s]+?)\s+(?:to\s+)?(integrate|build|develop|design|create|deploy|manage|scale|optimize|launch|ship|migrate|maintain|test|implement|deliver|automate)\b", "partnered_verb"),
    (r"^helped\s+([a-z\s]+?)\s+to\b", "partnered_to"),
    (r"^helped\s+(?:the\s+)?", "Collaborated with "),
    (r"^assisted\s+in\s+([a-z]+ing)\b", "gerund"),
    (r"^assisted\s+with\b", "Coordinated"),
    (r"^assisted\b", "Supported"),
    (r"^responsible\s+for\s+([a-z]+ing)\b", "gerund"),
    (r"^responsible\s+for\b", "Owned end-to-end delivery of"),
    (r"^involved\s+in\s+([a-z]+ing)\b", "gerund"),
    (r"^involved\s+in\b", "Contributed to"),
    (r"^participated\s+in\b", "Collaborated on"),
    (r"^did\s+code\s+reviews?\b", "Conducted peer code reviews"),
    (r"^did\b", "Executed"),
    (r"^made\b", "Designed and built"),
    (r"^used\b", "Leveraged"),
    (r"^got\b", "Achieved"),
    (r"^had\b", "Maintained"),
    (r"^handled\b", "Orchestrated"),
    (r"^dealt\s+with\b", "Resolved"),
    (r"^tried\s+to\b", "Spearheaded efforts to"),
    (r"^contributed\s+to\b", "Enhanced"),
]

GERUND_TO_PAST = {
    "implementing": "Implemented",
    "building": "Built",
    "developing": "Developed",
    "designing": "Designed",
    "creating": "Created",
    "managing": "Managed",
    "testing": "Tested",
    "deploying": "Deployed",
    "maintaining": "Maintained",
    "optimizing": "Optimized",
    "integrating": "Integrated",
    "automating": "Automated",
    "analyzing": "Analyzed",
    "leading": "Led",
    "migrating": "Migrated",
    "refactoring": "Refactored",
    "monitoring": "Monitored",
    "scaling": "Scaled",
}

DOMAIN_IMPACTS = [
    (
        ("api", "endpoint", "backend", "microservice", "server", "database", "sql", "query", "cache", "redis"),
        [
            "reducing average API response latency by ~35%",
            "sustaining 99.9% service reliability across production traffic",
        ],
    ),
    (
        ("frontend", "ui", "ux", "react", "next", "page", "component", "css", "dashboard", "web"),
        [
            "cutting initial page load time by 40% and improving Core Web Vitals",
            "streamlining user workflows across key customer-facing views",
        ],
    ),
    (
        ("review", "test", "qa", "ci/cd", "pipeline", "deploy", "docker", "kubernetes", "release"),
        [
            "cutting post-release defects by 30% and accelerating release velocity",
            "shortening build-to-deploy turnaround time by 45%",
        ],
    ),
    (
        ("ml", "model", "data", "etl", "analytics", "pipeline", "training", "nlp", "python"),
        [
            "improving prediction precision and cutting batch processing runtime by 2x",
            "processing structured datasets reliably for downstream reporting",
        ],
    ),
    (
        ("team", "junior", "mentor", "lead", "stakeholder", "cross-functional", "agile", "sprint"),
        [
            "accelerating onboarding ramp-up and boosting sprint delivery consistency by 20%",
            "aligning engineering deliverables cleanly with product milestones",
        ],
    ),
]

DEFAULT_IMPACTS = [
    "improving overall system efficiency and maintainability by ~25%",
    "delivering measurable reliability and execution speed gains",
]


def _pick_domain_impacts(bullet_lower: str) -> list[str]:
    for keywords, impacts in DOMAIN_IMPACTS:
        if any(k in bullet_lower for k in keywords):
            return impacts
    return DEFAULT_IMPACTS


def _rewrite_weak_starter(bullet: str) -> tuple[str, bool, str]:
    """
    Returns (cleaned_bullet, had_weak_starter, weak_word_found).
    """
    trimmed = bullet.strip().rstrip(".")
    lower = trimmed.lower()

    for pattern, repl in PHRASAL_REPLACEMENTS:
        m = re.match(pattern, lower)
        if not m:
            continue
        matched_span = m.group(0)
        rest = trimmed[len(matched_span):].strip()

        if repl == "gerund":
            gerund = m.group(1).lower()
            past = GERUND_TO_PAST.get(gerund)
            if not past:
                # Naive -ing -> -ed fallback
                stem = gerund[:-3]
                past = (stem + "ed").capitalize()
            new_text = f"{past} {rest}".strip()
            return new_text, True, matched_span.split()[0]

        if repl == "partnered_verb":
            who = m.group(1).strip()
            verb = m.group(2).strip()
            new_text = f"Partnered with the {who} to {verb} {rest}".strip()
            return new_text, True, "helped"

        if repl == "partnered_to":
            who = trimmed[len("helped "):m.end() - len(" to")].strip()
            new_text = f"Partnered with {who} to {rest}".strip()
            return new_text, True, "helped"

        new_text = f"{repl} {rest}".strip() if not repl.endswith(" ") else f"{repl}{rest}".strip()
        return new_text, True, matched_span.split()[0]

    first_word = lower.split()[0].rstrip(",") if lower.split() else ""
    if first_word in WEAK_VERBS:
        rest = " ".join(trimmed.split()[1:])
        return f"Spearheaded {rest}".strip(), True, first_word

    return trimmed, False, ""


def _inject_keyword_if_relevant(text: str, missing_keywords: list[str]) -> str:
    if not missing_keywords:
        return text
    kw = missing_keywords[0]
    if kw.lower() in text.lower():
        return text
    return f"{text} utilizing {kw}"


class ResumeAlterer:
    def analyze_and_alter(
        self,
        bullets: list[str],
        job_description: str = "",
        full_text: str = "",
    ) -> dict:
        jd_lower = (job_description or "").lower()
        jd_skills = sorted(
            {
                s
                for s in ALL_SKILLS
                if re.search(r"\b" + re.escape(s) + r"\b", jd_lower)
            }
        )
        combined_resume = (full_text or "\n".join(bullets)).lower()
        missing_jd_skills = [
            s.title()
            for s in jd_skills
            if not re.search(r"\b" + re.escape(s) + r"\b", combined_resume)
        ]
        matched_jd_skills = [
            s.title()
            for s in jd_skills
            if re.search(r"\b" + re.escape(s) + r"\b", combined_resume)
        ]

        optimized = []
        strong_count = 0

        for idx, raw_bullet in enumerate(bullets):
            bullet = re.sub(r"^[•\-\*–▪]\s*", "", raw_bullet).strip()
            if not bullet:
                continue

            rewritten_base, is_weak, weak_word = _rewrite_weak_starter(bullet)
            has_metrics = bool(re.search(r"\d", bullet))
            first_word = bullet.split()[0].lower().rstrip(",") if bullet.split() else ""
            starts_strong = first_word in STRONG_VERBS

            reasons = []
            if is_weak:
                reasons.append(f"Weak/passive starter ('{weak_word}')")
            elif not starts_strong:
                reasons.append("Could start with a stronger action verb")
            if not has_metrics:
                reasons.append("Missing quantifiable impact or scale metrics")

            suggestions = []
            if not is_weak and has_metrics:
                status = "strong"
                strong_count += 1
                reason = "Strong action verb and quantifiable metrics detected."
                # Still offer a JD-tailored variant if JD has missing keywords
                if missing_jd_skills:
                    kw_idx = idx % len(missing_jd_skills)
                    suggestions.append(
                        _inject_keyword_if_relevant(bullet.rstrip("."), [missing_jd_skills[kw_idx]]) + "."
                    )
            else:
                status = "weak"
                reason = " and ".join(reasons) + "."
                impacts = _pick_domain_impacts(bullet.lower())

                # Variant 1: Clean strong rewrite + domain-matched impact metric
                v1 = rewritten_base.rstrip(".,;")
                if not has_metrics:
                    v1 = f"{v1}, {impacts[0]}."
                else:
                    v1 = f"{v1}."
                suggestions.append(v1)

                # Variant 2: JD-tailored or architectural alternative
                v2_base = rewritten_base.rstrip(".,;")
                if not is_weak and not starts_strong:
                    v2_base = f"Engineered {v2_base[0].lower() + v2_base[1:]}" if len(v2_base) > 1 else v2_base
                if missing_jd_skills:
                    kw = missing_jd_skills[idx % len(missing_jd_skills)]
                    v2 = f"{v2_base} with {kw}, {impacts[1]}."
                else:
                    v2 = f"{v2_base}, {impacts[1]}."
                if v2 != v1:
                    suggestions.append(v2)

            optimized.append({
                "original": bullet,
                "status": status,
                "reason": reason,
                "suggestions": suggestions,
                "has_metrics": has_metrics,
                "starts_strong": starts_strong or (not is_weak and starts_strong),
            })

        total = len(optimized)
        strength_score = round((strong_count / total) * 100) if total else 0

        tailored_summary = ""
        if jd_skills or matched_jd_skills:
            top_skills = ", ".join((matched_jd_skills + missing_jd_skills)[:5])
            tailored_summary = (
                f"Results-driven Software Engineer experienced in {top_skills}, "
                f"focused on building scalable, high-reliability systems with measurable impact."
            )

        return {
            "optimized": optimized,
            "ai_powered": False,
            "engine": "rule_based",
            "summary": {
                "total_bullets": total,
                "strong_bullets": strong_count,
                "weak_bullets": total - strong_count,
                "strength_score": strength_score,
                "matched_jd_skills": matched_jd_skills[:12],
                "missing_jd_skills": missing_jd_skills[:12],
                "tailored_summary": tailored_summary,
            },
        }

    async def analyze_and_alter_async(
        self,
        bullets: list[str],
        job_description: str = "",
        full_text: str = "",
        use_ai: bool = True,
    ) -> dict:
        baseline = self.analyze_and_alter(bullets=bullets, job_description=job_description, full_text=full_text)
        api_key = (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
        if not use_ai or not api_key or not baseline["optimized"]:
            return baseline

        try:
            prompt = (
                "You are an expert technical resume editor. Rewrite each bullet point below into 2 stronger, "
                "ATS-friendly alternatives using crisp past-tense action verbs, clear scope, and realistic metric placeholders "
                "(only if no number exists). Never invent false technologies unless mentioned in the bullet or target JD.\n"
                f"Target Job Description (optional): {(job_description or '')[:1200]}\n"
                f"Bullets JSON: {json.dumps([o['original'] for o in baseline['optimized']])}\n"
                'Return strict JSON: {"rewrites": [{"suggestions": ["...", "..."]}], "tailored_summary": "..."}'
            )
            url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.post(
                    url,
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.4},
                    },
                )
            if res.status_code != 200:
                return baseline
            raw_text = (
                res.json()
                .get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            parsed = json.loads(raw_text)
            rewrites = parsed.get("rewrites") or []
            for idx, item in enumerate(baseline["optimized"]):
                if idx < len(rewrites):
                    ai_sugs = [s.strip() for s in (rewrites[idx].get("suggestions") or []) if isinstance(s, str) and s.strip()]
                    if ai_sugs:
                        item["suggestions"] = ai_sugs[:2]
            if isinstance(parsed.get("tailored_summary"), str) and parsed["tailored_summary"].strip():
                baseline["summary"]["tailored_summary"] = parsed["tailored_summary"].strip()
            baseline["ai_powered"] = True
            baseline["engine"] = "gemini-2.5-flash"
            return baseline
        except Exception:
            return baseline
