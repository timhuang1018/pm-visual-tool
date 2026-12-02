import { useEffect, useState, type FormEvent } from 'react';
import type { AgentSession, ProjectMeta, SessionQuestion } from '../../../shared/types';

const STALE_MS = 10 * 60_000;
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const stateLabel = { working: 'Working', idle: 'Idle', closed: 'Closed', stale: 'No recent activity' };
type Answer = (id: string, question: string, text: string) => Promise<unknown>;

function useSessionClock(hasWorking: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!hasWorking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [hasWorking]);
  return now;
}

function displayState(session: AgentSession, now: number) {
  return session.state === 'working' && now - Date.parse(session.updatedAt) >= STALE_MS ? 'stale' : session.state;
}

function projectName(session: AgentSession, projects: ProjectMeta[]) {
  const project = projects.find((entry) => entry.id === session.projectId) ?? (projects.length === 1 ? projects[0] : undefined);
  return project?.name ?? session.projectId ?? 'Workspace';
}

export function SessionStrip({ sessions, projects, selection, onSelect }: {
  sessions: AgentSession[];
  projects: ProjectMeta[];
  selection?: string;
  onSelect: (id: string) => void;
}) {
  const now = useSessionClock(sessions.some((session) => session.state === 'working'));
  const today = new Date(now).toDateString();

  return (
    <section className="session-strip" aria-label="Agent sessions">
      {sessions.length ? (
        <ul className="session-list" aria-label="Sessions by latest update">
          {sessions.map((session) => {
            const updated = new Date(session.updatedAt);
            const state = displayState(session, now);
            const pending = session.questions?.filter((question) => !question.answer).length ?? 0;
            const title = projectName(session, projects);
            const summary = session.summary ?? session.activity;
            return (
              <li key={session.id} className={`session-card session-${state}`}>
                <button type="button" className="session-heading" aria-current={selection === session.id ? 'true' : undefined} onClick={() => onSelect(session.id)}>
                  <span className="session-meta">
                    <strong className="session-title" title={title}>{title}</strong>
                    {pending > 0 && <span className="session-badge" aria-label={`${pending} pending questions`}>{pending}</span>}
                    <time dateTime={session.updatedAt} title={`Updated ${fullFormat.format(updated)}`}>
                      {updated.toDateString() === today ? timeFormat.format(updated) : dateFormat.format(updated)}
                    </time>
                  </span>
                  <span className="session-work">
                    <span className="session-summary" title={summary}>{summary}</span>
                    <span className="session-state" title={stateLabel[state]}>{state === 'stale' ? 'Stale' : stateLabel[state]}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <span className="session-empty">No sessions yet</span>}
    </section>
  );
}

export function SessionPanel({ session, projects, onAnswer }: {
  session?: AgentSession;
  projects: ProjectMeta[];
  onAnswer: Answer;
}) {
  const now = useSessionClock(session?.state === 'working');
  const history = session?.history ?? [];
  const questions = session?.questions ?? [];
  const pending = questions.filter((question) => !question.answer);
  const answered = questions.filter((question) => question.answer);

  return (
    <div id="session-panel" className="panel-scroll session-panel" role="tabpanel" aria-labelledby="sessions-tab">
      {session ? (
        <>
          <header className="session-panel-heading">
            <h2>{projectName(session, projects)}</h2>
            <p>{session.summary ?? session.activity}</p>
            <div className="session-panel-meta">
              <span>{stateLabel[displayState(session, now)]}</span>
              <time dateTime={session.updatedAt}>{fullFormat.format(new Date(session.updatedAt))}</time>
            </div>
          </header>
          {pending.map((question) => <QuestionForm key={question.id} question={question} onReply={(text) => onAnswer(session.id, question.id, text)} />)}
          {history.length > 0 || answered.length > 0 ? (
            <>
              <h3>History</h3>
              <ul className="session-history">
                {history.map((entry, index) => (
                  <li key={`${entry.at}-${index}`}>
                    <time dateTime={entry.at} title={fullFormat.format(new Date(entry.at))}>{timeFormat.format(new Date(entry.at))}</time>
                    <span>{entry.text}</span>
                  </li>
                ))}
                {answered.map((question) => (
                  <li key={question.id} className="session-answered">
                    <span>{question.text}</span>
                    <strong>{question.answer?.text}</strong>
                  </li>
                ))}
              </ul>
            </>
          ) : pending.length === 0 && <p className="empty">No session history yet.</p>}
        </>
      ) : <p className="empty">No sessions yet.</p>}
    </div>
  );
}

function QuestionForm({ question, onReply }: { question: SessionQuestion; onReply: (text: string) => Promise<unknown> }) {
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text.trim() || pending) return;
    setPending(true);
    setError('');
    try {
      await onReply(text.trim());
    } catch (error) {
      setError(String((error as Error).message));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="session-question" onSubmit={submit}>
      <label htmlFor={`reply-${question.id}`}>{question.text}</label>
      <div className="session-reply">
        <input id={`reply-${question.id}`} className="input" value={text} onChange={(event) => setText(event.target.value)} placeholder="Write a reply…" maxLength={500} />
        <button className="btn btn-xs" disabled={!text.trim() || pending}>Reply</button>
      </div>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
