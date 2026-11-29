import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import type {
  CareerBook,
  CareerCommand,
  CareerPath,
  CareerSkill,
  PathStatus,
  SkillStage,
  SourceKind,
  SourceStatus,
} from "@lifequest/vault-core";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { api } from "@/lib/ipc";
import { useLiveData } from "@/state/LiveDataProvider";
import { useVault } from "@/state/VaultProvider";
import "@/styles/skills.css";

const STAGES: SkillStage[] = ["spotted", "practicing", "can-do"];
const PATH_STATUSES: PathStatus[] = ["current", "exploring", "parked"];
const SOURCE_KINDS: SourceKind[] = ["tweet", "article", "video", "course", "other"];
const SOURCE_STATUSES: SourceStatus[] = ["inbox", "studying", "absorbed"];

function stageLabel(stage: SkillStage): string {
  return stage === "can-do" ? "can do" : stage;
}

function isBook(value: unknown): value is CareerBook {
  return !!value && typeof value === "object" && "installed" in value && "paths" in value;
}

function othersOn(book: CareerBook, skillId: string, pathId: string): string[] {
  return book.links
    .filter((link) => link.skillId === skillId && link.pathId !== pathId)
    .map((link) => book.paths.find((path) => path.id === link.pathId)?.name)
    .filter((name): name is string => !!name);
}

export default function SkillsPage() {
  const live = useLiveData();
  const { snapshot } = useVault();
  const [book, setBook] = useState<CareerBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pathId, setPathId] = useState<string | null>(null);
  const [view, setView] = useState<"ledger" | "tree">("ledger");

  useEffect(() => {
    let cancelled = false;
    api()
      .careerGet()
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setError(result.error);
          return;
        }
        if (isBook(result.value)) setBook(result.value);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [live]);

  useEffect(() => {
    if (!book) return;
    if (pathId && book.paths.some((path) => path.id === pathId)) return;
    const next = book.paths.find((path) => path.status === "current") ?? book.paths[0];
    setPathId(next?.id ?? null);
  }, [book, pathId]);

  async function run(command: CareerCommand): Promise<CareerBook | null> {
    setBusy(true);
    setError(null);
    try {
      const result = await api().careerApply(command);
      if (!result.ok) {
        setError(result.error);
        return null;
      }
      if (!isBook(result.value)) return null;
      setBook(result.value);
      return result.value;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusy(false);
    }
  }

  const path = book?.paths.find((item) => item.id === pathId) ?? null;

  return (
    <div className="skills-page">
      <header className="skills-page__header">
        <WingEyebrow page="Skills" />
        <h1 className="stub-page__title">Skills</h1>
        <p className="stub-page__desc muted">
          Paths, the skills each path requires, the sources you are studying, and the
          routines an agent can run.
        </p>
      </header>
      {error ? (
        <p className="skills-error" role="alert">
          {error}
        </p>
      ) : null}
      {!book ? <p className="muted">Loading skills…</p> : null}
      {book && (book.archived || !book.installed || !book.domainLive) ? (
        <Setup book={book} busy={busy} onInstall={() => void run({ type: "install" })} />
      ) : null}
      {book && book.installed && book.domainLive ? (
        <Editor
          book={book}
          path={path}
          view={view}
          busy={busy}
          goals={snapshot?.goals ?? []}
          onView={setView}
          onSelectPath={setPathId}
          run={run}
        />
      ) : null}
    </div>
  );
}

function Setup({
  book,
  busy,
  onInstall,
}: {
  book: CareerBook;
  busy: boolean;
  onInstall: () => void;
}) {
  if (book.archived) {
    return (
      <section className="skills-setup">
        <p>Career is archived. Unarchive it in Settings, then set up the book.</p>
      </section>
    );
  }
  return (
    <section className="skills-setup">
      <p>
        The career book lives in the Career area. Set it up to keep paths, the skills
        each path requires, the sources you are studying, and the routines an agent can run.
      </p>
      <Button onClick={onInstall} disabled={busy}>
        Set up the career book
      </Button>
    </section>
  );
}

function Editor({
  book,
  path,
  view,
  busy,
  goals,
  onView,
  onSelectPath,
  run,
}: {
  book: CareerBook;
  path: CareerPath | null;
  view: "ledger" | "tree";
  busy: boolean;
  goals: { id: string; name: string }[];
  onView: (view: "ledger" | "tree") => void;
  onSelectPath: (id: string) => void;
  run: (command: CareerCommand) => Promise<CareerBook | null>;
}) {
  const [pathName, setPathName] = useState("");
  const [skillName, setSkillName] = useState("");
  const [existingSkill, setExistingSkill] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [sourceKind, setSourceKind] = useState<SourceKind>("article");
  const [sourceUrl, setSourceUrl] = useState("");
  const [routineName, setRoutineName] = useState("");
  const [routineUrl, setRoutineUrl] = useState("");
  const [routineSkill, setRoutineSkill] = useState("");

  const skillIds = useMemo(
    () => new Set(path ? book.links.filter((link) => link.pathId === path.id).map((link) => link.skillId) : []),
    [book.links, path],
  );
  const profile = path
    ? book.links.filter((link) => link.pathId === path.id)
    : [];
  const loose = book.skills.filter((skill) => !book.links.some((link) => link.skillId === skill.id));
  const available = book.skills.filter((skill) => path && !skillIds.has(skill.id));
  const sources = path
    ? book.sources.filter(
        (source) => source.pathId === path.id || (source.skillId !== "" && skillIds.has(source.skillId)),
      )
    : book.sources.filter((source) => source.pathId === "");
  const routines = path
    ? book.routines.filter((routine) => skillIds.has(routine.skillId))
    : [];
  const viewedGap = path
    ? book.gaps
        .filter((gap) => gap.pathId === path.id)
        .sort((a, b) => b.deficit - a.deficit || a.skillName.localeCompare(b.skillName))[0] ?? null
    : null;

  function addPath(event: FormEvent) {
    event.preventDefault();
    const name = pathName.trim();
    if (!name) return;
    const known = new Set(book.paths.map((item) => item.id));
    void run({ type: "createPath", name }).then((next) => {
      if (!next) return;
      const created = next.paths.find((item) => !known.has(item.id));
      if (created) onSelectPath(created.id);
      setPathName("");
    });
  }

  function addSkill(event: FormEvent) {
    event.preventDefault();
    if (!path) return;
    const name = skillName.trim();
    if (!name) return;
    const known = new Set(book.skills.map((skill) => skill.id));
    void run({ type: "createSkill", name }).then(async (next) => {
      if (!next) return;
      const created = next.skills.find((skill) => !known.has(skill.id));
      if (created) await run({ type: "linkSkill", pathId: path.id, skillId: created.id, bar: "can-do" });
      setSkillName("");
    });
  }

  return (
    <>
      <div className="skills-paths">
        {book.paths.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`skills-path${item.id === path?.id ? " is-selected" : ""}${item.status === "current" ? " is-current" : ""}`}
            onClick={() => onSelectPath(item.id)}
          >
            {item.name}
            {item.status === "current" ? <span className="skills-path__mark">Current</span> : null}
          </button>
        ))}
      </div>
      <form className="skills-form" onSubmit={addPath}>
        <label>
          New path
          <input value={pathName} onChange={(event) => setPathName(event.target.value)} />
        </label>
        <Button type="submit" disabled={busy || !pathName.trim()}>
          Add path
        </Button>
      </form>

      <SegmentedControl
        className="skills-page__switch"
        ariaLabel="Skills view"
        value={view}
        onChange={onView}
        options={[
          { value: "ledger", label: "Ledger" },
          { value: "tree", label: "Tree" },
        ]}
      />

      {path ? (
        <p className="skills-banner">
          {viewedGap
            ? `Next gap: ${viewedGap.skillName} is ${stageLabel(viewedGap.stage)}. This path needs ${stageLabel(viewedGap.bar)}.`
            : profile.length > 0
              ? "Every required skill is at the bar."
              : "This path has no required skills yet."}
        </p>
      ) : (
        <p className="skills-banner">Add a path to see its profile.</p>
      )}

      {path ? (
        <section className="skills-panel skills-meta">
          <label>
            Status
            <select
              value={path.status}
              disabled={busy}
              onChange={(event) =>
                void run({ type: "setPathStatus", id: path.id, status: event.target.value as PathStatus })
              }
            >
              {PATH_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
          <label>
            Goal
            <select
              value={path.goalId}
              disabled={busy}
              onChange={(event) => void run({ type: "setPathGoal", id: path.id, goalId: event.target.value })}
            >
              <option value="">No goal</option>
              {path.goalId && !goals.some((goal) => goal.id === path.goalId) ? (
                <option value={path.goalId}>{path.goalId}</option>
              ) : null}
              {goals.map((goal) => (
                <option key={goal.id} value={goal.id}>
                  {goal.name}
                </option>
              ))}
            </select>
          </label>
        </section>
      ) : null}

      {view === "ledger" ? (
        <>
          <section className="skills-panel skills-section">
            <h2>Profile</h2>
            {path && profile.length > 0 ? (
              <table className="skills-table">
                <thead>
                  <tr>
                    <th>Skill</th>
                    <th>Stage</th>
                    <th>Bar</th>
                    <th>Needs</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.map((link) => {
                    const skill = book.skills.find((item) => item.id === link.skillId);
                    if (!skill) return null;
                    const also = othersOn(book, skill.id, path.id);
                    const below = book.gaps.some(
                      (gap) => gap.pathId === path.id && gap.skillId === skill.id,
                    );
                    return (
                      <tr key={link.id}>
                        <td>
                          {skill.name}
                          {below ? <span className="skills-below"> Below the bar</span> : null}
                          {also.length > 0 ? (
                            <span className="skills-also">Also on {also.join(", ")}</span>
                          ) : null}
                        </td>
                        <td>
                          <select
                            aria-label={`${skill.name} stage`}
                            value={skill.stage}
                            disabled={busy}
                            onChange={(event) =>
                              void run({
                                type: "setSkillStage",
                                id: skill.id,
                                stage: event.target.value as SkillStage,
                              })
                            }
                          >
                            {STAGES.map((stage) => (
                              <option key={stage} value={stage}>
                                {stageLabel(stage)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            aria-label={`${skill.name} bar`}
                            value={link.bar}
                            disabled={busy}
                            onChange={(event) =>
                              void run({
                                type: "setBar",
                                pathId: path.id,
                                skillId: skill.id,
                                bar: event.target.value as SkillStage,
                              })
                            }
                          >
                            {STAGES.map((stage) => (
                              <option key={stage} value={stage}>
                                {stageLabel(stage)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <NeedControl book={book} skill={skill} busy={busy} run={run} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="muted">Required skills show up here.</p>
            )}
            <form className="skills-form" onSubmit={addSkill}>
              <label>
                New skill
                <input
                  value={skillName}
                  onChange={(event) => setSkillName(event.target.value)}
                  disabled={!path}
                />
              </label>
              <Button type="submit" disabled={busy || !path || !skillName.trim()}>
                Add skill
              </Button>
            </form>
            {path && available.length > 0 ? (
              <form
                className="skills-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!existingSkill) return;
                  void run({ type: "linkSkill", pathId: path.id, skillId: existingSkill, bar: "can-do" });
                  setExistingSkill("");
                }}
              >
                <label>
                  Skill already learned
                  <select value={existingSkill} onChange={(event) => setExistingSkill(event.target.value)}>
                    <option value="">Choose a skill</option>
                    {available.map((skill) => (
                      <option key={skill.id} value={skill.id}>
                        {skill.name}
                      </option>
                    ))}
                  </select>
                </label>
                <Button type="submit" disabled={busy || !existingSkill}>
                  Add to this path
                </Button>
              </form>
            ) : null}
            {loose.length > 0 ? (
              <p className="muted">Not on a path yet: {loose.map((skill) => skill.name).join(", ")}</p>
            ) : null}
          </section>

          <section className="skills-panel skills-section">
            <h2>Curriculum</h2>
            {sources.length === 0 ? <p className="muted">No sources on this path yet.</p> : null}
            {sources.length > 0 ? (
              <table className="skills-table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Kind</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((source) => (
                    <tr key={source.id}>
                      <td>
                        {source.url ? (
                          <a href={source.url} target="_blank" rel="noreferrer">
                            {source.name}
                          </a>
                        ) : (
                          source.name
                        )}
                      </td>
                      <td>{source.kind}</td>
                      <td>
                        <select
                          aria-label={`${source.name} status`}
                          value={source.status}
                          disabled={busy}
                          onChange={(event) =>
                            void run({
                              type: "setSourceStatus",
                              id: source.id,
                              status: event.target.value as SourceStatus,
                            })
                          }
                        >
                          {SOURCE_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <form
              className="skills-form"
              onSubmit={(event) => {
                event.preventDefault();
                const name = sourceName.trim();
                if (!name) return;
                void run({
                  type: "addSource",
                  name,
                  kind: sourceKind,
                  url: sourceUrl.trim(),
                  ...(path ? { pathId: path.id } : {}),
                }).then(() => {
                  setSourceName("");
                  setSourceUrl("");
                });
              }}
            >
              <label>
                New source
                <input value={sourceName} onChange={(event) => setSourceName(event.target.value)} />
              </label>
              <label>
                Kind
                <select value={sourceKind} onChange={(event) => setSourceKind(event.target.value as SourceKind)}>
                  {SOURCE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Link
                <input value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} />
              </label>
              <Button type="submit" disabled={busy || !sourceName.trim()}>
                Add source
              </Button>
            </form>
          </section>

          <section className="skills-panel skills-section">
            <h2>Routines</h2>
            <p className="muted">
              A routine is the agent's procedure. The installed mark is your record. It does
              not copy a file into the companion.
            </p>
            {routines.length === 0 ? <p className="muted">No routines for this path yet.</p> : null}
            {routines.map((routine) => {
              const skill = book.skills.find((item) => item.id === routine.skillId);
              return (
                <label key={routine.id} className="skills-check">
                  <input
                    type="checkbox"
                    checked={routine.installed}
                    disabled={busy}
                    onChange={(event) =>
                      void run({
                        type: "setRoutineInstalled",
                        id: routine.id,
                        installed: event.target.checked,
                      })
                    }
                  />
                  <span>
                    {routine.name}
                    {skill ? ` · ${skill.name}` : ""}
                    {routine.url ? ` · ${routine.url}` : ""}
                  </span>
                </label>
              );
            })}
            <form
              className="skills-form"
              onSubmit={(event) => {
                event.preventDefault();
                const name = routineName.trim();
                if (!name || !routineSkill) return;
                void run({
                  type: "addRoutine",
                  name,
                  skillId: routineSkill,
                  url: routineUrl.trim(),
                }).then(() => {
                  setRoutineName("");
                  setRoutineUrl("");
                });
              }}
            >
              <label>
                New routine
                <input value={routineName} onChange={(event) => setRoutineName(event.target.value)} />
              </label>
              <label>
                Skill
                <select value={routineSkill} onChange={(event) => setRoutineSkill(event.target.value)}>
                  <option value="">Choose a skill</option>
                  {(path ? book.skills.filter((skill) => skillIds.has(skill.id)) : book.skills).map((skill) => (
                    <option key={skill.id} value={skill.id}>
                      {skill.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Link
                <input value={routineUrl} onChange={(event) => setRoutineUrl(event.target.value)} />
              </label>
              <Button type="submit" disabled={busy || !routineName.trim() || !routineSkill}>
                Add routine
              </Button>
            </form>
          </section>
        </>
      ) : (
        <section className="skills-panel skills-section">
          <h2>Tree</h2>
          {path ? <SkillTree book={book} path={path} /> : <p className="muted">Add a path to see the tree.</p>}
        </section>
      )}
    </>
  );
}

function NeedControl({
  book,
  skill,
  busy,
  run,
}: {
  book: CareerBook;
  skill: CareerSkill;
  busy: boolean;
  run: (command: CareerCommand) => Promise<CareerBook | null>;
}) {
  const [needsId, setNeedsId] = useState("");
  const filed = book.needs.filter((need) => need.skillId === skill.id);
  const options = book.skills.filter(
    (item) => item.id !== skill.id && !filed.some((need) => need.needsId === item.id),
  );
  return (
    <div className="skills-needs">
      {filed.map((need) => (
        <span key={need.id} className="muted">
          {book.skills.find((item) => item.id === need.needsId)?.name ?? "Skill"}
        </span>
      ))}
      {options.length > 0 ? (
        <>
          <select aria-label={`${skill.name} needs`} value={needsId} onChange={(event) => setNeedsId(event.target.value)}>
            <option value="">Needs</option>
            {options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <Button
            disabled={busy || !needsId}
            onClick={() => {
              void run({ type: "addNeed", skillId: skill.id, needsId });
              setNeedsId("");
            }}
          >
            Add
          </Button>
        </>
      ) : null}
    </div>
  );
}

function SkillTree({ book, path }: { book: CareerBook; path: CareerPath }) {
  const onPath = new Set(
    book.links.filter((link) => link.pathId === path.id).map((link) => link.skillId),
  );
  const neededOnPath = new Set(
    book.needs
      .filter((need) => onPath.has(need.skillId) && onPath.has(need.needsId))
      .map((need) => need.needsId),
  );
  const roots = [...onPath].filter((id) => !neededOnPath.has(id));
  const shown = roots.length > 0 ? roots : [...onPath];
  if (shown.length === 0) {
    return <p className="muted">This path has no required skills yet. They hang here once you add them.</p>;
  }
  return (
    <div>
      <div className="skills-tree__path">{path.name}</div>
      <ul className="skills-tree">
        {shown.map((id) => (
          <TreeNode key={id} book={book} pathId={path.id} skillId={id} trail={new Set()} />
        ))}
      </ul>
    </div>
  );
}

function TreeNode({
  book,
  pathId,
  skillId,
  trail,
}: {
  book: CareerBook;
  pathId: string;
  skillId: string;
  trail: Set<string>;
}): ReactNode {
  if (trail.has(skillId)) return null;
  const skill = book.skills.find((item) => item.id === skillId);
  if (!skill) return null;
  const next = new Set(trail);
  next.add(skillId);
  const children = book.needs.filter((need) => need.skillId === skillId);
  const also = othersOn(book, skillId, pathId);
  return (
    <li>
      <div className={`skills-tree__node skills-tree__node--${skill.stage}`}>
        {skill.name}
        <span className="skills-also">{stageLabel(skill.stage)}</span>
        {also.length > 0 ? <span className="skills-also">Also on {also.join(", ")}</span> : null}
      </div>
      {children.length > 0 ? (
        <ul>
          {children.map((need) => (
            <TreeNode
              key={need.id}
              book={book}
              pathId={pathId}
              skillId={need.needsId}
              trail={next}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
