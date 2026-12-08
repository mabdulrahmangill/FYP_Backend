/**
 * AI module (SRS 3.2.13 - 3.2.16, Appendix A.2).
 *
 * Lightweight, explainable algorithms - no heavy ML infrastructure:
 *  - Task recommendations  : content-based filtering, binary cosine similarity on skill sets
 *  - Applicant ranking     : weighted skill match + profile strength + proposal quality
 *  - Profile strength      : rule-based checklist scored 0-100
 *  - Skill gap detection   : frequency analysis of skills demanded by open tasks
 *  - Text analysis (opt.)  : Gemini API with a rule-based fallback if the API is unavailable
 */
import { env } from '../config/env.js';
import { normSkill } from '../utils/helpers.js';

const toSet = (arr) => new Set((arr || []).map(normSkill).filter(Boolean));

/** Binary cosine similarity between two skill sets (0..1). */
export function cosine(aArr, bArr) {
  const a = toSet(aArr);
  const b = toSet(bArr);
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / Math.sqrt(a.size * b.size);
}

/** Share of the task's required skills that the student already has (0..1). */
export function coverage(studentSkills, taskSkills) {
  const s = toSet(studentSkills);
  const t = toSet(taskSkills);
  if (!t.size) return 0;
  let inter = 0;
  for (const x of t) if (s.has(x)) inter += 1;
  return inter / t.size;
}

export function skillBreakdown(studentSkills, taskSkills) {
  const s = toSet(studentSkills);
  const matched = [];
  const missing = [];
  for (const skill of taskSkills || []) (s.has(normSkill(skill)) ? matched : missing).push(skill);
  return { matched, missing };
}

/** Task match percentage 0-100 shown on cards (blend of coverage and cosine, small interest bonus). */
export function taskMatchScore(student, task) {
  const base = 0.65 * coverage(student.skills, task.requiredSkills) + 0.35 * cosine(student.skills, task.requiredSkills);
  const interested = toSet(student.interests);
  const bonus = interested.has(normSkill(task.category)) ? 0.08 : 0;
  return Math.round(Math.min(1, base + bonus) * 100);
}

/** Rule-based proposal quality 0-100 (length, structure, skill mentions). */
export function proposalQuality(text, taskSkills = []) {
  const t = String(text || '').trim();
  if (!t) return 0;
  let score = Math.min(50, Math.round((t.length / 400) * 50)); // up to 50 for ~400 chars
  const lower = t.toLowerCase();
  const mentioned = (taskSkills || []).filter((s) => lower.includes(normSkill(s))).length;
  if (taskSkills.length) score += Math.round((mentioned / taskSkills.length) * 30);
  else score += 15;
  if (/\b(i|my|have|built|experience|project|worked)\b/i.test(t)) score += 10;
  if (/[.!?]/.test(t) && t.split(/\s+/).length >= 25) score += 10;
  return Math.min(100, score);
}

/** Applicant ranking score (SRS 3.2.14): skill match dominates. */
export function applicantScore({ student, task, proposal }) {
  const skill = 0.6 * coverage(student.skills, task.requiredSkills) + 0.4 * cosine(student.skills, task.requiredSkills);
  const strength = (student.profileStrengthScore || 0) / 100;
  const quality = proposalQuality(proposal, task.requiredSkills) / 100;
  return Math.round(Math.min(1, 0.7 * skill + 0.2 * strength + 0.1 * quality) * 100);
}

/** Top-N task recommendations for a student (SRS 3.2.13). */
export function recommendTasks(student, openTasks, { limit = 5, appliedTaskIds = new Set(), applicantCounts = {} } = {}) {
  const candidates = openTasks.filter((t) => !appliedTaskIds.has(String(t._id)));
  const hasData = (student.skills || []).length > 0;

  if (!hasData) {
    // insufficient data -> popular tasks + prompt to complete profile
    const popular = [...candidates]
      .sort((a, b) => (applicantCounts[String(b._id)] || 0) - (applicantCounts[String(a._id)] || 0) || b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((task) => ({ task, matchPercentage: null, matchedSkills: [], missingSkills: task.requiredSkills }));
    return { insufficientData: true, items: popular };
  }

  const items = candidates
    .map((task) => {
      const { matched, missing } = skillBreakdown(student.skills, task.requiredSkills);
      return { task, matchPercentage: taskMatchScore(student, task), matchedSkills: matched, missingSkills: missing };
    })
    .sort((a, b) => b.matchPercentage - a.matchPercentage || b.task.createdAt - a.task.createdAt)
    .slice(0, limit);
  return { insufficientData: false, items };
}

/** Profile strength (SRS 3.2.15): points per completed field, total 100. */
export const PROFILE_CHECKLIST = [
  { key: 'education', label: 'Add your education details', points: 15, done: (p) => Boolean(p.education) },
  { key: 'skills', label: 'Add at least one skill', points: 15, done: (p) => (p.skills || []).length >= 1 },
  { key: 'skills3', label: 'List three or more skills', points: 10, done: (p) => (p.skills || []).length >= 3 },
  { key: 'interests', label: 'Add your areas of interest', points: 10, done: (p) => (p.interests || []).length >= 1 },
  { key: 'githubLink', label: 'Link your GitHub profile', points: 10, done: (p) => Boolean(p.githubLink) },
  { key: 'linkedinLink', label: 'Link your LinkedIn profile', points: 10, done: (p) => Boolean(p.linkedinLink) },
  { key: 'portfolioLinks', label: 'Add a portfolio link', points: 10, done: (p) => (p.portfolioLinks || []).length >= 1 },
  { key: 'profilePicture', label: 'Upload a profile picture', points: 10, done: (p) => Boolean(p.profilePicture) },
  { key: 'resume', label: 'Upload your resume', points: 10, done: (p) => Boolean(p.resume) },
];

export function analyzeProfileStrength(profile) {
  let score = 0;
  const suggestions = [];
  for (const item of PROFILE_CHECKLIST) {
    if (item.done(profile)) score += item.points;
    else suggestions.push({ key: item.key, label: item.label, points: item.points });
  }
  return { score, suggestions };
}

/** Curated learning links; anything else gets a generic search link. */
const RESOURCES = {
  react: 'https://react.dev/learn',
  javascript: 'https://javascript.info/',
  typescript: 'https://www.typescriptlang.org/docs/handbook/intro.html',
  'node.js': 'https://nodejs.org/en/learn',
  nodejs: 'https://nodejs.org/en/learn',
  mongodb: 'https://learn.mongodb.com/',
  python: 'https://docs.python.org/3/tutorial/',
  figma: 'https://help.figma.com/hc/en-us/articles/360040328273',
  'ui design': 'https://www.figma.com/resource-library/ui-design-basics/',
  css: 'https://web.dev/learn/css',
  html: 'https://web.dev/learn/html',
  sql: 'https://www.w3schools.com/sql/',
  git: 'https://git-scm.com/book/en/v2',
  seo: 'https://developers.google.com/search/docs/fundamentals/seo-starter-guide',
  'data analysis': 'https://www.kaggle.com/learn/pandas',
  excel: 'https://support.microsoft.com/excel',
};
export const resourceFor = (skill) =>
  RESOURCES[normSkill(skill)] || `https://www.google.com/search?q=${encodeURIComponent(`learn ${skill} for beginners`)}`;

const GENERAL_SKILLS = ['Communication', 'Git', 'JavaScript', 'Problem Solving', 'Teamwork', 'Time Management'];

/** Skill-gap suggestions (SRS 3.2.16) - frequency analysis over open tasks. */
export function suggestSkillGaps(studentSkills, openTasks, limit = 8) {
  const have = toSet(studentSkills);
  const freq = new Map();
  for (const task of openTasks) {
    for (const skill of task.requiredSkills || []) {
      const k = normSkill(skill);
      if (!k || have.has(k)) continue;
      const cur = freq.get(k) || { skill, demand: 0 };
      cur.demand += 1;
      freq.set(k, cur);
    }
  }
  let items = [...freq.values()].sort((a, b) => b.demand - a.demand).slice(0, limit);
  const general = items.length === 0;
  if (general) {
    items = GENERAL_SKILLS.filter((s) => !have.has(normSkill(s))).slice(0, limit).map((skill) => ({ skill, demand: 0 }));
  }
  return {
    general,
    openTaskCount: openTasks.length,
    items: items.map((i) => ({ ...i, resource: resourceFor(i.skill) })),
  };
}

/** Rule-based proposal feedback used when Gemini is unavailable (SRS 2.4 fallback). */
export function ruleBasedProposalFeedback(text, taskSkills = []) {
  const t = String(text || '').trim();
  const score = proposalQuality(t, taskSkills);
  const tips = [];
  if (t.length < 150) tips.push('Write a little more - aim for 3-5 sentences explaining why you are a good fit.');
  const lower = t.toLowerCase();
  const missing = taskSkills.filter((s) => !lower.includes(normSkill(s)));
  if (missing.length) tips.push(`Mention relevant experience with: ${missing.slice(0, 4).join(', ')}.`);
  if (!/\b(built|created|developed|designed|completed|worked|project)\b/i.test(t)) {
    tips.push('Reference a concrete project or example that proves your skills.');
  }
  if (!tips.length) tips.push('Great cover note - clear, specific and relevant.');
  return { score, tips, source: 'rule-based' };
}

/** Optional Gemini analysis; always degrades gracefully to rule-based feedback. */
export async function proposalFeedback(text, task) {
  const fallback = ruleBasedProposalFeedback(text, task?.requiredSkills || []);
  if (!env.gemini.apiKey || env.isTest) return fallback;
  try {
    const prompt =
      `You are a career coach for beginners applying to a micro-internship.\n` +
      `Task: ${task.title}. Required skills: ${(task.requiredSkills || []).join(', ')}.\n` +
      `Student cover note: """${text}"""\n` +
      `Give exactly 3 short, concrete improvement tips as a JSON array of strings. No extra text.`;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.gemini.model}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.gemini.apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const json = await res.json();
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const match = raw.match(/\[[\s\S]*\]/);
    const tips = match ? JSON.parse(match[0]).map(String).slice(0, 3) : [];
    if (!tips.length) throw new Error('Empty Gemini response');
    return { score: fallback.score, tips, source: 'gemini' };
  } catch (err) {
    console.warn('[ai] Gemini unavailable, using rule-based fallback:', err.message);
    return fallback;
  }
}
