import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Actor, AgentSession } from '../shared/types';
import { HttpError, isAgent } from './store';

const TOOL_UPDATE_INTERVAL_MS = 15_000;
const MAX_SESSIONS = 50;
const MAX_HISTORY = 10;
const MAX_QUESTIONS = 20;

/** Recent sessions belong to the whole board server, including projects with no tasks. */
export class SessionStore {
  private file: string;
  private sessions: AgentSession[] = [];

  constructor(dir: string) {
    this.file = path.join(dir, 'sessions', 'latest.json');
    if (existsSync(this.file)) {
      try {
        const saved: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
        if (Array.isArray(saved)) this.sessions = saved;
      } catch (error) {
        console.error('Unable to read agent sessions:', error);
      }
    }
  }

  list(): AgentSession[] {
    return this.sessions;
  }

  find(id: string): AgentSession | undefined {
    return this.sessions.find((session) => session.id === id);
  }

  get(id: string): AgentSession {
    const session = this.find(id);
    if (!session) throw new HttpError(404, 'Session not found');
    return session;
  }

  update(id: string, actor: Actor, input: unknown, projectId?: string): boolean {
    if (!/^[\w][\w.:-]{0,127}$/.test(id)) throw new HttpError(400, 'Invalid session ID');
    if (!isAgent(actor) || actor.length > 54) throw new HttpError(400, 'A session needs an agent actor');
    const { kind, text } = (input ?? {}) as { kind?: unknown; text?: unknown };
    const previous = this.find(id);
    const now = Date.now();
    const session: AgentSession = {
      id,
      actor,
      state: 'idle',
      activity: 'Session opened',
      ...previous,
      projectId: previous?.projectId ?? projectId,
      updatedAt: new Date(now).toISOString(),
    };
    switch (kind) {
      case 'start':
        if (previous && previous.state !== 'closed') return false;
        session.state = 'idle';
        break;
      case 'prompt':
        session.state = 'working';
        session.activity = 'Working on a request';
        session.promptedAt = session.updatedAt;
        delete session.summary;
        delete session.summaryAt;
        break;
      case 'tool':
        if (previous?.state === 'closed') return false;
        session.activity = shortText(text);
        if (
          previous &&
          previous.state === 'working' &&
          (previous.summary || previous.activity !== 'Working on a request') &&
          now - Date.parse(previous.updatedAt) < TOOL_UPDATE_INTERVAL_MS
        ) return false;
        session.state = 'working';
        break;
      case 'idle':
      case 'close': {
        const state = kind === 'idle' ? 'idle' : 'closed';
        if (!previous || previous.state === state || previous.state === 'closed') return false;
        session.state = state;
        break;
      }
      case 'summary':
        session.summary = shortText(text, 'Work summary', 140);
        if (session.summary !== previous?.summary) session.summaryAt = session.updatedAt;
        session.state = 'working';
        break;
      default:
        throw new HttpError(400, 'Unknown session update');
    }

    if (previous?.summary && previous.summary !== session.summary) {
      session.history = [{ text: previous.summary, at: previous.summaryAt ?? previous.updatedAt }, ...(previous.history ?? [])].slice(0, MAX_HISTORY);
    }
    this.save(session);
    return true;
  }

  ask(id: string, actor: Actor, value: unknown) {
    if (!isAgent(actor)) throw new HttpError(403, 'Only agents can post session questions');
    const session = this.get(id);
    const questions = session.questions ?? [];
    if (questions.filter((question) => !question.answer).length >= MAX_QUESTIONS)
      throw new HttpError(409, 'This session already has 20 questions waiting for answers');
    const askedAt = new Date().toISOString();
    const question = { id: randomUUID(), text: shortText(value, 'Question', 500), askedAt };
    const pending = questions.filter((entry) => !entry.answer);
    const answered = questions.filter((entry) => entry.answer).slice(0, MAX_QUESTIONS - pending.length - 1);
    this.save({ ...session, questions: [question, ...pending, ...answered], updatedAt: askedAt });
    return question;
  }

  answer(id: string, questionId: string, actor: Actor, value: unknown) {
    if (isAgent(actor)) throw new HttpError(403, 'Only the owner can answer session questions');
    const session = this.get(id);
    const questions = session.questions ?? [];
    const question = questions.find((entry) => entry.id === questionId);
    if (!question) throw new HttpError(404, 'Question not found');
    const text = shortText(value, 'Reply', 500);
    if (question.answer?.text === text) return false;
    if (question.answer) throw new HttpError(409, 'This question already has a reply');
    const at = new Date().toISOString();
    this.save({
      ...session,
      questions: questions.map((entry) => entry === question ? { ...entry, answer: { text, at } } : entry),
      updatedAt: at,
    });
    return true;
  }

  private save(session: AgentSession) {
    const next = [session, ...this.sessions.filter((entry) => entry.id !== session.id)]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .filter((entry, index) => index < MAX_SESSIONS || entry.questions?.some((question) => !question.answer));
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
    renameSync(tmp, this.file);
    this.sessions = next;
  }
}

function shortText(value: unknown, label = 'Session activity', limit = 140): string {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!text || text.length > limit) throw new HttpError(400, `${label} must be 1–${limit} characters`);
  return text;
}
