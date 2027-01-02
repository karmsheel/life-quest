import type { ReactNode } from "react";
import type { DocumentTarget } from "@lifequest/vault-core";

const MAP_COLORS = new Set([
  "gold",
  "red",
  "blue",
  "green",
  "orange",
  "purple",
  "teal",
  "pink",
]);

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const FIELD_LABELS: Record<string, string> = {
  domainSlug: "Domain",
  bodyMarkdown: "Notes",
  summary: "Summary",
  projectType: "Type",
  source: "Source",
  sourceUrl: "Source link",
  repoUrls: "Repositories",
  stateNote: "State note",
  title: "Title",
  status: "Status",
  priority: "Priority",
  startDate: "Start date",
  targetDate: "Target date",
  progress: "Progress",
  nextAction: "Next action",
  addUpdate: "Progress update",
  definitionOfDone: "Definition of done",
  horizonMonths: "Horizon",
  databaseName: "Database",
  databaseId: "Database",
  rowLabel: "Row",
  goalId: "Goal",
  dayTypeId: "Day type",
  replacementId: "Replace with",
  sourceKind: "Source",
  columnId: "Column",
  columnName: "Column",
  options: "Options",
  previousOptions: "Options",
  relationDatabaseId: "Relates to",
  relationDatabaseName: "Relates to",
  pageId: "Page",
};

type Lookups = {
  goalName: (id: string) => string | null;
  domainName: (slug: string) => string;
};

type ChangeRow = {
  key: string;
  before: unknown;
  after: unknown;
  changed: boolean;
  /** The field key's readable name (a column name); the raw id stays as the tooltip. */
  keyLabel?: string | null;
  /** A relation cell's readable face; the raw id stays as the tooltip. */
  beforeLabel?: string | null;
  afterLabel?: string | null;
};

/** Column id to display label, as resolved for this Decision when it was read. */
type CellLabelMap = Record<string, string> | null;
/** Column id to column name, read for this Decision's field keys. */
type ColumnNameMap = Record<string, string> | null;

export function DecisionBody({
  target,
  proposed,
  previous,
  goalName,
  domainName,
  proposedDomainSlugs = null,
  previousDomainSlugs = null,
}: {
  target: DocumentTarget;
  proposed: string;
  previous: string | null;
  goalName: (id: string) => string | null;
  domainName: (slug: string) => string;
  /**
   * A library note's tags as the proposal leaves them, or null when the proposal
   * does not touch them. [] means "untag", which still has to be on the card.
   */
  proposedDomainSlugs?: string[] | null;
  previousDomainSlugs?: string[] | null;
}) {
  const lookups: Lookups = { goalName, domainName };
  const parsed = parseJson(proposed);
  const domainChange =
    proposedDomainSlugs !== null ? (
      <p className="decision-card__domain-change" data-testid="decision-domain-change">
        <span className="muted">Domains</span>
        <span className="decision-value--was">{domainList(previousDomainSlugs, domainName)}</span>
        <span aria-hidden="true">→</span>
        <span>{domainList(proposedDomainSlugs, domainName)}</span>
      </p>
    ) : null;

  if (!isRecord(parsed)) {
    return (
      <>
        {domainChange}
        <ProseCompare proposed={proposed} previous={previous} />
      </>
    );
  }

  return (
    <div className="decision-proposal">
      {domainChange}
      {renderStructured(target, parsed, previous, lookups)}
      <details className="decision-source">
        <summary>Exact proposal</summary>
        <pre>{JSON.stringify(parsed, null, 2)}</pre>
      </details>
    </div>
  );
}

/**
 * A note tagged with no domain appears only in Overview; "None" is the operator's
 * word for that on the Documents page too. Slugs with no live area fall back to
 * the slug rather than disappearing from a card the operator is approving.
 */
function domainList(
  slugs: string[] | null,
  domainName: (slug: string) => string,
): string {
  if (!slugs || slugs.length === 0) return "None";
  return slugs.map((slug) => domainName(slug)).join(", ");
}

function renderStructured(
  target: DocumentTarget,
  body: Record<string, unknown>,
  previous: string | null,
  lookups: Lookups,
): ReactNode {
  switch (target.type) {
    case "database":
    case "database-row":
      return <DatabaseBody target={target} body={body} previous={previous} lookups={lookups} />;
    case "goal":
      return <GoalBody body={body} previous={previous} lookups={lookups} />;
    case "project":
      return <ProjectBody body={body} previous={previous} lookups={lookups} />;
    case "day-template":
      return <DayTemplateBody body={body} lookups={lookups} />;
    case "page":
      return <PageBody body={body} />;
    case "pins":
      return <PinsBody body={body} />;
    case "mapping":
      return <MappingBody body={body} />;
    // KAR-70: the pairing Decision carries no document body. Its proposed
    // body is the fingerprint and the door the caller arrived on, and the
    // generic body would render those as if they were field edits.
    case "agent-pairing":
      return <PairingBody body={body} />;
    case "kit-install":
      return (
        <p className="decision-lead">
          {target.kit === "career"
            ? "Install the Career kit."
            : target.kit === "mentors"
              ? "Install the Digital Mentors kit."
              : "Install the Finance kit."}
        </p>
      );
    case "assumption-set":
      return <AssumptionBody body={body} lookups={lookups} />;
    case "view":
      return <ViewBody body={body} />;
    case "database-batch":
      return <BatchBody body={body} lookups={lookups} />;
    default:
      return <GenericBody body={body} previous={previous} lookups={lookups} />;
  }
}

function BatchBody({
  body,
  lookups,
}: {
  body: Record<string, unknown>;
  lookups: Lookups;
}) {
  if (body.op !== "insert-rows" || !Array.isArray(body.rows)) {
    return <GenericBody body={body} previous={null} lookups={lookups} />;
  }
  const databaseName =
    typeof body.databaseName === "string" && body.databaseName ? body.databaseName : "database";
  const columnNames = stringMap(body.columnNames);
  const rows = body.rows.filter(isRecord);
  return (
    <>
      <p className="decision-lead">Insert {rows.length} rows into {databaseName}.</p>
      {rows.map((row, index) => {
        const cells = isRecord(row.cells) ? row.cells : null;
        // The read path adds a row's relation names as `cellLabels`; without
        // them a relation cell reads as the id the write payload carries.
        const cellLabels = stringMap(row.cellLabels);
        const label =
          typeof row.rowLabel === "string" && row.rowLabel ? row.rowLabel : `Row ${index + 1}`;
        return (
          <ChangeTable
            key={typeof row.id === "string" ? row.id : `row-${index}`}
            lead={label}
            rows={rowsFrom(null, cells, "after", { after: cellLabels, columns: columnNames })}
            mode="after"
            lookups={lookups}
          />
        );
      })}
    </>
  );
}

/**
 * KAR-70: what the operator approves when they approve a pairing.
 *
 * The fingerprint is the 12-hex hash of the bearer — the only handle on
 * the caller that is safe to show and to store. The raw bearer is not here
 * and never was.
 */
function PairingBody({ body }: { body: Record<string, unknown> }) {
  const fingerprint = typeof body.fingerprint === "string" ? body.fingerprint : "—";
  const door = typeof body.door === "string" ? body.door : "—";
  return (
    <div className="decision-proposal">
      <p className="decision-lead">
        Connect this agent. It starts read-only, with no domain assigned and
        Schedule off — you grant what it may reach from Agents.
      </p>
      <dl className="settings-hermes">
        <div className="settings-field">
          <span>Fingerprint</span>
          <p className="muted">{fingerprint}</p>
        </div>
        <div className="settings-field">
          <span>Door</span>
          <p className="muted">{door}</p>
        </div>
      </dl>
    </div>
  );
}

/**
 * Agent-built dashboard views: what the operator approves is a chart or table
 * on their dashboard. The lead names what will appear and WHERE, because a
 * pinned proposal does the whole job on approval — the copy must not send the
 * operator looking for an Add-pin row that has nothing left to do. The preview
 * rows are the same data the card would show on the day of the proposal.
 */
function ViewBody({ body }: { body: Record<string, unknown> }) {
  const spec = body.spec as Record<string, unknown> | undefined;
  const preview = body.preview as
    | { rows?: unknown[]; blocks?: { rows?: unknown[] }[]; currency?: string; warnings?: string[] }
    | undefined;
  if (!spec || typeof spec !== "object") {
    return <p className="decision-lead">Save a dashboard view. (Spec missing from this proposal.)</p>;
  }
  const title = typeof spec.title === "string" ? spec.title : "Saved view";
  const presentation = typeof spec.presentation === "string" ? spec.presentation : "table";
  // A composed proposal previews one row set per panel, so the count has to
  // cover both shapes or a three-panel card would claim zero rows.
  const rowCount = Array.isArray(preview?.blocks)
    ? preview.blocks.reduce((n, b) => n + (b.rows?.length ?? 0), 0)
    : preview?.rows?.length;
  const pinned = typeof body.boardSlug === "string" || body.boardSlug === null;
  const boardName =
    body.boardSlug === null
      ? "the Life dashboard"
      : typeof body.boardSlug === "string"
        ? `the ${body.boardSlug} dashboard`
        : "";
  const measureColumn =
    typeof spec.measureColumnId === "string" && spec.measureColumnId
      ? labelForName(
          spec.measureColumnId,
          typeof spec.measureColumnName === "string" ? spec.measureColumnName : null,
        )
      : "";
  const groupBy =
    typeof spec.groupBy === "string" && spec.groupBy
      ? labelForName(
          spec.groupBy,
          typeof spec.groupByName === "string" ? spec.groupByName : null,
        )
      : "";
  return (
    <div className="decision-proposal">
      <p className="decision-lead">
        {pinned
          ? `Pin a dashboard card on ${boardName}: ${title} (${presentation}`
          : `Save a dashboard view: ${title} (${presentation}`}
        {rowCount != null ? ` — showing ${rowCount} row${rowCount === 1 ? "" : "s"} today` : ""}).
        {pinned
          ? " Approve to save it and put it on that board; the dashboard's lock stays as it is."
          : " Approve, then pin it from the dashboard's Add-pin row."}
      </p>
      <dl className="settings-hermes">
        <div className="settings-field">
          <span>Measure</span>
          <p className="muted">
            {typeof spec.measure === "string" ? spec.measure : "?"}
            {/* "avg-per" is the one measure whose name does not say what it
                divides by, and on a locked board this line is the operator's
                only description of the card they are approving. */}
            {typeof spec.per === "string" && spec.per ? ` per ${spec.per}` : ""}
            {measureColumn ? ` of ${measureColumn}` : ""}
          </p>
        </div>
        <div className="settings-field">
          <span>Group by</span>
          <p className="muted">
            {groupBy
              ? groupBy
              : typeof spec.timeBucket === "string" && spec.timeBucket
                ? `time (${spec.timeBucket})`
                : "everything in the window"}
          </p>
        </div>
        {preview?.currency ? (
          <div className="settings-field">
            <span>Currency</span>
            <p className="muted">{preview.currency}</p>
          </div>
        ) : null}
        {preview?.warnings && preview.warnings.length > 0 ? (
          <div className="settings-field">
            <span>Warnings</span>
            <p className="muted">{preview.warnings.join("; ")}</p>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

function DatabaseBody({
  target,
  body,
  previous,
  lookups,
}: {
  target: Extract<DocumentTarget, { type: "database" | "database-row" }>;
  body: Record<string, unknown>;
  previous: string | null;
  lookups: Lookups;
}) {
  const op = typeof body.op === "string" ? body.op : "";
  const cellLabels = stringMap(body.cellLabels);
  const previousCellLabels = stringMap(body.previousCellLabels);
  const columnNames = stringMap(body.columnNames);
  const databaseName =
    typeof body.databaseName === "string" && body.databaseName
      ? body.databaseName
      : typeof body.name === "string"
        ? body.name
        : labelize(target.databaseId);

  if (op === "create-database") {
    const name = typeof body.name === "string" ? body.name : databaseName;
    return <p className="decision-lead">Create a database named {name}.</p>;
  }

  if (op === "add-column") {
    // A relation is proposed by database id. The read path resolves that to the
    // target's name; the id is only shown when it could not be resolved.
    const keys = ["name", "type", "options", "relationDatabaseId", "relationDatabaseName"].filter(
      (key) => key in body && !isEmpty(body[key]),
    );
    const collapsed = keys.includes("relationDatabaseName")
      ? keys.filter((key) => key !== "relationDatabaseId")
      : keys;
    const rows: ChangeRow[] = collapsed.map((key) => ({
      key,
      before: undefined,
      after: body[key],
      changed: true,
    }));
    return (
      <ChangeTable
        lead={`Add a column to ${databaseName}.`}
        rows={rows}
        mode="after"
        lookups={lookups}
      />
    );
  }

  if (op === "add-column-option") {
    // The column is the subject, not the thing that changes: the proposal only
    // appends choices, so the two option lists side by side are the whole change.
    const columnName =
      typeof body.columnName === "string" && body.columnName
        ? body.columnName
        : typeof body.columnId === "string"
          ? labelize(body.columnId)
          : "column";
    const rows: ChangeRow[] = [
      {
        key: "options",
        before: body.previousOptions,
        after: body.options,
        changed: true,
      },
    ];
    return (
      <ChangeTable
        lead={`Add to the options of the "${columnName}" column in ${databaseName}`}
        rows={rows}
        mode="diff"
        lookups={lookups}
      />
    );
  }

  if (op === "delete-database") {
    // The operator is removing a whole table, its rows with it. The count is on
    // the card because it is the difference between deleting an empty shell and
    // losing a ledger, and there is no undo.
    const rowCount = typeof body.rowCount === "number" ? body.rowCount : null;
    const rows: ChangeRow[] = [
      { key: "name", before: databaseName, after: undefined, changed: true },
    ];
    if (rowCount !== null) {
      rows.push({ key: "rows", before: rowCount, after: undefined, changed: true });
    }
    return (
      <>
        <ChangeTable
          lead={`Delete the database "${databaseName}"`}
          rows={rows}
          mode="before"
          lookups={lookups}
        />
        <p className="decision-lead">
          {rowCount === null
            ? "Its rows are deleted with it."
            : rowCount === 0
              ? "It has no rows yet."
              : `Its ${rowCount} ${rowCount === 1 ? "row is" : "rows are"} deleted with it.`}{" "}
          This cannot be undone.
        </p>
      </>
    );
  }

  if (op === "merge-databases") {
    // A merge is one approval for two effects: the sources' rows move into the
    // target, then the sources themselves go. The lead says both, because
    // approving "merge" must not hide a deletion.
    const sources = Array.isArray(body.sources) ? body.sources.filter(isRecord) : [];
    const count = sources.length;
    const databaseWord = count === 1 ? "database" : "databases";
    const doomedWord = count === 1 ? "source" : `${count} sources`;
    const sourcesLead =
      count === 0
        ? `Merge databases into "${databaseName}".`
        : `Merge ${count} ${databaseWord} into "${databaseName}", then delete the ${doomedWord}.`;
    const sourceRows: ChangeRow[] = sources.map((source, index) => {
      const name =
        typeof source.name === "string" && source.name ? source.name : `Source ${index + 1}`;
      const rowCount = typeof source.rowCount === "number" ? source.rowCount : null;
      const id = typeof source.databaseId === "string" && source.databaseId ? source.databaseId : "";
      return {
        // The id is the only unique key — several sources may share a name,
        // which is the drift this op exists to collapse — and it stays the
        // tooltip while the source's own name is the field label.
        key: id || `source-${index}`,
        keyLabel: name,
        // ChangeTable drops an empty "before" cell, so an unknown count keeps a
        // placeholder rather than losing the source from the card entirely.
        before: rowCount === null ? "—" : `${rowCount} ${rowCount === 1 ? "row" : "rows"}`,
        after: undefined,
        changed: true,
      };
    });
    const addedColumns = Array.isArray(body.newColumns)
      ? body.newColumns
          .filter(isRecord)
          .map((column) => (typeof column.name === "string" ? column.name.trim() : ""))
          .filter(Boolean)
      : [];
    const columnsSentence = `${addedColumns.length === 1 ? "Add the column" : "Add the columns"} ${addedColumns
      .map((name) => `"${name}"`)
      .join(", ")} to "${databaseName}".`;
    return (
      <>
        <ChangeTable lead={sourcesLead} rows={sourceRows} mode="before" lookups={lookups} />
        {addedColumns.length > 0 ? <p className="decision-lead">{columnsSentence}</p> : null}
        <p className="decision-lead muted">
          {body.dedupe === false
            ? "Duplicate rows are kept, including exact ones."
            : "Exact duplicate rows are skipped."}
        </p>
      </>
    );
  }

  if (op && op !== "upsert" && op !== "delete") {
    return <GenericBody body={body} previous={previous} lookups={lookups} />;
  }

  const after = isRecord(body.cells) ? body.cells : null;
  const embeddedBefore = isRecord(body.previousCells) ? body.previousCells : null;
  const previousParsed = parseJson(previous ?? "");
  const before =
    embeddedBefore ??
    (isRecord(previousParsed) && !("op" in previousParsed) ? previousParsed : null);

  if (op === "delete") {
    const rows = rowsFrom(before, null, "before", {
      before: previousCellLabels,
      columns: columnNames,
    });
    return (
      <ChangeTable
        lead={`Delete this row from ${databaseName}.`}
        rows={rows}
        mode="before"
        lookups={lookups}
      />
    );
  }

  const creating = target.type === "database-row" ? target.rowId == null : before == null;
  if (creating || before == null) {
    return (
      <ChangeTable
        lead={`Add a row to ${databaseName}.`}
        rows={rowsFrom(null, after, "after", { after: cellLabels, columns: columnNames })}
        mode="after"
        lookups={lookups}
      />
    );
  }

  return (
    <ChangeTable
      lead={`Update a row in ${databaseName}.`}
      rows={rowsFrom(before, after, "diff", {
        before: previousCellLabels,
        after: cellLabels,
        columns: columnNames,
      })}
      mode="diff"
      lookups={lookups}
    />
  );
}

function GoalBody({
  body,
  previous,
  lookups,
}: {
  body: Record<string, unknown>;
  previous: string | null;
  lookups: Lookups;
}) {
  const command = typeof body.type === "string" ? body.type : "";
  const prior = parseJson(previous ?? "");
  const priorRec = isRecord(prior) ? prior : null;

  if (command === "deleteGoal") {
    const rows = priorRec ? rowsFrom(priorRec, null, "before").filter((row) => row.key !== "id") : [];
    return (
      <ChangeTable lead="Delete this goal." rows={rows} mode="before" lookups={lookups} />
    );
  }

  if (command === "createGoal" || command === "updateGoal") {
    const keys = Object.keys(body).filter((key) => key !== "type" && key !== "id");
    const rows: ChangeRow[] = keys.map((key) => ({
      key,
      before: priorRec && key in priorRec ? priorRec[key] : undefined,
      after: body[key],
      changed: !(priorRec && key in priorRec && sameValue(priorRec[key], body[key])),
    }));
    return (
      <ChangeTable
        lead={command === "createGoal" ? "Create this goal." : "Update this goal."}
        rows={rows}
        mode={command === "createGoal" || !priorRec ? "after" : "diff"}
        lookups={lookups}
      />
    );
  }

  return <GenericBody body={body} previous={previous} lookups={lookups} />;
}

function ProjectBody({
  body,
  previous,
  lookups,
}: {
  body: Record<string, unknown>;
  previous: string | null;
  lookups: Lookups;
}) {
  const command = typeof body.type === "string" ? body.type : "";

  if (command === "closeProject") {
    const prior = parseJson(previous ?? "");
    const notes =
      isRecord(prior) && typeof prior.bodyMarkdown === "string" ? prior.bodyMarkdown.trim() : "";
    return (
      <section className="decision-section">
        <p className="decision-lead">Close this project.</p>
        {notes ? <pre className="decision-prose">{notes}</pre> : null}
      </section>
    );
  }

  if (command === "createProject") {
    // A project ships rich: the operator should see every attribute the agent
    // chose, not only the id fields and the body.
    const keys = [
      "title",
      "summary",
      "projectType",
      "source",
      "sourceUrl",
      "repoUrls",
      "stateNote",
      "goalId",
      "domainSlug",
      "status",
      "priority",
      "startDate",
      "targetDate",
      "progress",
      "nextAction",
      "bodyMarkdown",
    ].filter((key) => key in body && !isEmpty(body[key]));
    return (
      <ChangeTable
        lead="Open this project."
        rows={keys.map((key) => ({ key, before: undefined, after: body[key], changed: true }))}
        mode="after"
        lookups={lookups}
      />
    );
  }

  if (command === "updateProject") {
    // An agent project update is Decision-gated. The proposal carries the patch
    // and `previous` is the project as it stands, so the operator reads a diff —
    // and `addUpdate` is one of the changed fields, not a separate message.
    const patch = isRecord(body.patch) ? body.patch : {};
    const prior = parseJson(previous ?? "");
    const priorRec = isRecord(prior) ? prior : null;
    const rows: ChangeRow[] = Object.keys(patch).map((key) => ({
      key,
      before: priorRec && key in priorRec ? priorRec[key] : undefined,
      after: patch[key],
      changed: !(priorRec && key in priorRec && sameValue(priorRec[key], patch[key])),
    }));
    return (
      <ChangeTable
        lead="Update this project."
        rows={rows}
        mode={priorRec ? "diff" : "after"}
        lookups={lookups}
      />
    );
  }

  return <GenericBody body={body} previous={previous} lookups={lookups} />;
}

function DayTemplateBody({ body, lookups }: { body: Record<string, unknown>; lookups: Lookups }) {
  const command = typeof body.type === "string" ? body.type : "";

  if (command === "setDefaultWeekdayType") {
    const weekday = typeof body.weekday === "number" ? WEEKDAYS[body.weekday] ?? "Weekday" : "Weekday";
    const dayType =
      typeof body.dayTypeId === "string"
        ? textOf(body.dayTypeId, "dayTypeId", lookups)
        : "no default";
    return (
      <p className="decision-lead">
        {weekday} uses {dayType}.
      </p>
    );
  }

  if (command === "setDefaultWeeklyItems") {
    return (
      <section className="decision-section">
        <p className="decision-lead">Replace the default weekly items.</p>
        <ItemList items={body.items} />
      </section>
    );
  }

  if (command === "deleteDayType") {
    return (
      <p className="decision-lead">
        Delete this day type
        {typeof body.replacementId === "string"
          ? `, and move its days to ${textOf(body.replacementId, "replacementId", lookups)}`
          : ""}
        .
      </p>
    );
  }

  if (command === "createDayType" || command === "updateDayType") {
    const keys = ["name", "color"].filter((key) => key in body && !isEmpty(body[key]));
    return (
      <section className="decision-section">
        <ChangeTable
          lead={command === "createDayType" ? "Create this day type." : "Update this day type."}
          rows={keys.map((key) => ({ key, before: undefined, after: body[key], changed: true }))}
          mode="after"
          lookups={lookups}
        />
        {"items" in body ? <ItemList items={body.items} /> : null}
      </section>
    );
  }

  return <GenericBody body={body} previous={null} lookups={lookups} />;
}

function PageBody({ body }: { body: Record<string, unknown> }) {
  const blocks = Array.isArray(body.blocks) ? body.blocks.filter(isRecord) : [];
  return (
    <section className="decision-section">
      <p className="decision-lead">
        {blocks.length === 0
          ? "Clear every block on this page."
          : `Set this page to ${blocks.length} ${blocks.length === 1 ? "block" : "blocks"}.`}
      </p>
      {blocks.length > 0 ? (
        <ol className="decision-blocks">
          {blocks.map((block, index) => {
            const summary = blockSummary(block);
            return (
              <li
                key={typeof block.id === "string" ? block.id : index}
                className="decision-block"
                title={summary.ids || undefined}
              >
                <span className="decision-block__kind">{summary.kind}</span>
                {summary.detail ? <span className="decision-block__detail">{summary.detail}</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

function PinsBody({ body }: { body: Record<string, unknown> }) {
  const pins = Array.isArray(body.pins) ? body.pins.filter(isRecord) : [];
  return (
    <section className="decision-section">
      <p className="decision-lead">
        {pins.length === 0 ? "Clear the pin board." : `Set ${pins.length} ${pins.length === 1 ? "pin" : "pins"}.`}
      </p>
      {pins.length > 0 ? (
        <ol className="decision-pins">
          {pins.map((pin, index) => (
            <li key={typeof pin.id === "string" ? pin.id : index} className="decision-pin">
              <span className="decision-pin__n">{index + 1}</span>
              <span>{pinLabel(pin)}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function MappingBody({ body }: { body: Record<string, unknown> }) {
  const columns = Array.isArray(body.columns) ? body.columns.filter(isRecord) : [];
  const databaseId = typeof body.databaseId === "string" ? body.databaseId : "";
  const databaseName = typeof body.databaseName === "string" ? body.databaseName : "";
  const database = databaseName
    ? labelize(databaseName)
    : databaseId && !isUuid(databaseId)
      ? labelize(databaseId)
      : "";
  return (
    <section className="decision-section">
      <p className="decision-lead">
        {databaseName || databaseId ? (
          <span title={databaseId || undefined}>
            {database
              ? `Map incoming columns onto ${database}.`
              : "Map incoming columns onto a database."}
          </span>
        ) : (
          "Map incoming columns onto a database."
        )}
      </p>
      {columns.length > 0 ? (
        <table className="decision-fields">
          <thead>
            <tr>
              <th scope="col">Source</th>
              <th scope="col">Column</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column, index) => {
              const source = typeof column.source === "string" ? column.source : "—";
              const columnId = typeof column.columnId === "string" ? column.columnId : "";
              const columnName =
                typeof column.columnName === "string" ? column.columnName : "";
              return (
                <tr key={`${source}-${index}`}>
                  <td>{source}</td>
                  <td title={columnName && columnId ? columnId : undefined}>
                    {columnId || columnName ? (
                      labelize(columnName || columnId)
                    ) : (
                      <span className="decision-empty">Unmapped</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="decision-lead">No columns are mapped.</p>
      )}
    </section>
  );
}

function AssumptionBody({ body, lookups }: { body: Record<string, unknown>; lookups: Lookups }) {
  const rows: ChangeRow[] = ["name", "horizonMonths"]
    .filter((key) => key in body && !isEmpty(body[key]))
    .map((key) => ({ key, before: undefined, after: body[key], changed: true }));
  const deltas = Array.isArray(body.deltas) ? body.deltas.filter(isRecord) : [];
  return (
    <section className="decision-section">
      <ChangeTable lead="Save this assumption set." rows={rows} mode="after" lookups={lookups} />
      {deltas.length > 0 ? (
        <ul className="decision-checklist">
          {deltas.map((delta, index) => (
            <li key={index}>{deltaLine(delta)}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function GenericBody({
  body,
  previous,
  lookups,
}: {
  body: Record<string, unknown>;
  previous: string | null;
  lookups: Lookups;
}) {
  const prior = parseJson(previous ?? "");
  const priorRec = isRecord(prior) ? prior : null;
  const hidden = new Set([
    "type",
    "id",
    "expectedUpdatedAt",
    "schemaVersion",
    "previousCells",
    "cells",
    "previousCellLabels",
    "cellLabels",
    "columnNames",
  ]);
  const rows = rowsFrom(priorRec, body, priorRec ? "diff" : "after").filter(
    (row) => !hidden.has(row.key),
  );
  const verb = typeof body.type === "string" ? labelize(body.type) : "Proposed change";
  return <ChangeTable lead={verb} rows={rows} mode={priorRec ? "diff" : "after"} lookups={lookups} />;
}

function ChangeTable({
  lead,
  rows,
  mode,
  lookups,
}: {
  lead: string;
  rows: ChangeRow[];
  mode: "diff" | "after" | "before";
  lookups: Lookups;
}) {
  const visible = rows.filter((row) => {
    if (mode === "after") return !isEmpty(row.after);
    if (mode === "before") return !isEmpty(row.before);
    return true;
  });
  const changed = mode === "diff" ? visible.filter((row) => row.changed) : visible;
  const unchanged = mode === "diff" ? visible.filter((row) => !row.changed) : [];
  const sentence = /[.!?]$/.test(lead) ? lead : `${lead}.`;
  // One line, and it says what happens rather than how many fields moved: the
  // count alone told the operator nothing they could act on.
  const changeLead = mode === "diff" ? `${sentence} ${describeChanges(changed, lookups)}` : sentence;

  if (visible.length === 0) {
    return <p className="decision-lead">{changeLead}</p>;
  }

  return (
    <section className="decision-section">
      <p className="decision-lead">{changeLead}</p>
      <div className="decision-change">
        {changed.map((row) => (
          <ChangeRowView key={row.key} row={row} mode={mode} lookups={lookups} />
        ))}
        {unchanged.length > 0 ? (
          <details className="decision-unchanged">
            <summary>
              {unchanged.length} unchanged {unchanged.length === 1 ? "field" : "fields"}
            </summary>
            <div className="decision-change__unchanged">
              {unchanged.map((row) => (
                <ChangeRowView key={row.key} row={row} mode={mode} lookups={lookups} />
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </section>
  );
}

/**
 * One field's change. A scalar reads as a line — name, the value it had, the
 * value it takes — and a prose field reads as the lines that differ, because a
 * paragraph shown twice side by side made the operator find the edit themselves.
 * Neither spends a column on being a table.
 */
function ChangeRowView({
  row,
  mode,
  lookups,
}: {
  row: ChangeRow;
  mode: "diff" | "after" | "before";
  lookups: Lookups;
}) {
  const label = FIELD_LABELS[row.key] ?? labelForName(row.key, row.keyLabel);
  const title = row.keyLabel && row.keyLabel !== row.key ? row.key : undefined;
  const changed = mode === "diff" && row.changed;

  if (changed && isProseChange(row.key, row.before, row.after)) {
    return (
      <ProseDiff
        field={row.key}
        label={label}
        title={title}
        before={typeof row.before === "string" ? row.before : ""}
        after={typeof row.after === "string" ? row.after : ""}
      />
    );
  }

  // A diff prints the field's value once when it did not move; the pair only
  // appears where there is a before and an after to tell apart.
  const showWas = mode === "before" || changed;
  const showNow = mode !== "before";

  return (
    <div
      className={changed ? "decision-field decision-field--changed" : "decision-field"}
      data-decision-field={row.key}
    >
      <span className="decision-field__name" title={title}>
        {label}
      </span>
      <span className="decision-field__value">
        {showWas ? (
          <span className={changed ? "decision-field__was decision-value--was" : "decision-field__was"}>
            <ValueView
              value={row.before}
              field={row.key}
              lookups={lookups}
              label={row.beforeLabel}
            />
          </span>
        ) : null}
        {changed ? (
          <span className="decision-field__arrow" aria-hidden="true">
            →
          </span>
        ) : null}
        {showNow ? (
          <span className={changed ? "decision-field__now decision-value--now" : "decision-field__now"}>
            <ValueView value={row.after} field={row.key} lookups={lookups} label={row.afterLabel} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** A prose change: its field name, its counts, and the lines that moved. */
function ProseDiff({
  field,
  label,
  title,
  before,
  after,
}: {
  field: string;
  label: string;
  title?: string;
  before: string;
  after: string;
}) {
  const diff = lineDiff(before, after);
  return (
    <div
      className="decision-diff decision-field--changed"
      data-decision-field={field}
      data-was={before}
      data-now={after}
    >
      <div className="decision-diff__head">
        <span className="decision-diff__name" title={title}>
          {label}
        </span>
        <span className="decision-diff__stat">
          <span className="decision-diff__plus">+{diff.added}</span>
          <span className="decision-diff__minus">−{diff.removed}</span>
        </span>
      </div>
      <div className="decision-diff__body">
        {diff.blocks.map((block, index) =>
          block.kind === "lines" ? (
            <DiffLines key={index} lines={block.lines} />
          ) : (
            <details key={index} className="decision-diff__gap">
              <summary>
                {block.lines.length} unchanged {block.lines.length === 1 ? "line" : "lines"}
              </summary>
              <DiffLines lines={block.lines} />
            </details>
          ),
        )}
      </div>
    </div>
  );
}

function DiffLines({ lines }: { lines: DiffLineView[] }) {
  return (
    <>
      {lines.map((line, index) => (
        <div key={index} className={`decision-diff__line decision-diff__line--${line.kind}`}>
          <span className="decision-diff__no">{line.kind === "add" ? line.after : line.before}</span>
          <span className="decision-diff__sign" aria-hidden="true">
            {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
          </span>
          <span className="decision-diff__text">
            {line.segments ? (
              line.segments.map((segment, at) =>
                segment.kind === "same" ? (
                  <span key={at}>{segment.text}</span>
                ) : (
                  <span
                    key={at}
                    className={
                      segment.kind === "add" ? "decision-diff__ins" : "decision-diff__del"
                    }
                  >
                    {segment.text}
                  </span>
                ),
              )
            ) : line.text ? (
              line.text
            ) : (
              "\u00a0"
            )}
          </span>
        </div>
      ))}
    </>
  );
}

function ValueView({
  value,
  field,
  lookups,
  label,
}: {
  value: unknown;
  field: string;
  lookups: Lookups;
  label?: string | null;
}) {
  if (isEmpty(value)) return <span className="decision-empty">—</span>;
  // A relation cell holds a row id. The label is its readable face and the id
  // stays in the tooltip, so the operator reads prose without losing the value
  // the vault will actually store.
  const raw = typeof value === "string" ? value : null;
  if (label && label !== raw) return <span title={raw ?? undefined}>{label}</span>;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    if (field === "horizonMonths") return `${value.toLocaleString()} months`;
    if (field === "progress") return `${value.toLocaleString()}%`;
    return Number.isInteger(value)
      ? value.toLocaleString()
      : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  if (typeof value === "string") {
    if (field === "color" && MAP_COLORS.has(value)) return <ColorValue value={value} />;
    const shown = textOf(value, field, lookups);
    if (shown !== value) return <span title={value}>{shown}</span>;
    return <>{shown}</>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="decision-empty">None</span>;
    if (value.every(isItem)) return <ItemList items={value} />;
    if (value.every((entry) => typeof entry === "string" || typeof entry === "number")) {
      return value.map(String).join(", ");
    }
    return `${value.length} ${value.length === 1 ? "item" : "items"}`;
  }
  if (isRecord(value)) {
    // The progress-timeline entry is the one nested patch value an operator
    // reads as a sentence rather than as a field map.
    if (field === "addUpdate") {
      const note = typeof value.note === "string" ? value.note.trim() : "";
      const progress = typeof value.progress === "number" ? value.progress : null;
      return (
        <>
          {note ? note : <span className="decision-empty">No note</span>}
          {progress !== null ? (
            <span className="muted"> · {progress}%</span>
          ) : null}
        </>
      );
    }
    const entries = Object.entries(value).filter(([, entry]) => !isEmpty(entry));
    if (entries.length === 0) return <span className="decision-empty">—</span>;
    return entries
      .slice(0, 4)
      .map(([key, entry]) => `${FIELD_LABELS[key] ?? labelize(key)}: ${plain(entry)}`)
      .join(" · ");
  }
  return String(value);
}

function ItemList({ items }: { items: unknown }) {
  const list = Array.isArray(items) ? items.filter(isItem) : [];
  if (list.length === 0) return <span className="decision-empty">No items</span>;
  return (
    <ul className="decision-checklist">
      {list.map((item) => (
        <li key={item.id || item.text}>
          {item.text}
          {item.priority ? <span className="muted"> · {labelize(item.priority)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function ProseCompare({ proposed, previous }: { proposed: string; previous: string | null }) {
  const showCurrent = previous != null;
  return (
    <div className={showCurrent ? "decision-prose-grid" : "decision-prose-grid decision-prose-grid--single"}>
      {showCurrent ? (
        <section className="decision-prose-pane">
          <h3 className="decision-prose-pane__label">Current</h3>
          <pre className="decision-prose">{previous || "(empty)"}</pre>
        </section>
      ) : null}
      <section className="decision-prose-pane">
        <h3 className="decision-prose-pane__label">{showCurrent ? "Proposed" : "Proposed text"}</h3>
        <pre className="decision-prose">{proposed || "(empty)"}</pre>
      </section>
    </div>
  );
}

function blockSummary(block: Record<string, unknown>): {
  kind: string;
  detail: string;
  ids: string;
} {
  const kind = typeof block.kind === "string" ? block.kind : "block";
  const labels: Record<string, string> = {
    markdown: "Note",
    "bound-table": "Table",
    metric: "Metric",
    "date-range": "Dates",
    chart: "Chart",
    "goal-progress": "Goal progress",
    deadline: "Deadline",
    "budget-vs-actual": "Budget",
    "net-worth": "Net worth",
    "scenario-compare": "Scenario",
    script: "Script",
  };
  let detail = "";
  const raw: string[] = [];
  // The body carries a name beside each id the vault could resolve; without
  // one, labelize is the best the renderer can do for the id it holds.
  const named = (idField: string, nameField: string): { text: string; raw: string } => {
    const id = typeof block[idField] === "string" ? (block[idField] as string) : "";
    const name = typeof block[nameField] === "string" ? (block[nameField] as string) : "";
    if (id && name) return { text: labelize(name), raw: id };
    return { text: id ? labelize(id) : name, raw: "" };
  };
  if (kind === "markdown") detail = firstLine(typeof block.markdown === "string" ? block.markdown : "");
  else if (kind === "bound-table") {
    const table = named("databaseId", "databaseName");
    detail = table.text;
    if (table.raw) raw.push(table.raw);
  } else if (kind === "metric") {
    const column = named("columnId", "columnName");
    detail = [labelize(String(block.agg ?? "")), column.text].filter(Boolean).join(" · ");
    if (column.raw) raw.push(column.raw);
  } else if (kind === "chart") {
    const y = named("yColumnId", "yColumnName");
    detail = [labelize(String(block.chartType ?? "")), y.text].filter(Boolean).join(" · ");
    if (y.raw) raw.push(y.raw);
  } else if (kind === "date-range") {
    detail = `${plain(block.start) || "open"} – ${plain(block.end) || "open"}`;
  } else if (kind === "script" && typeof block.name === "string") detail = block.name;
  else if (kind === "scenario-compare") {
    const set = named("assumptionSetId", "assumptionSetName");
    detail = set.text;
    if (set.raw) raw.push(set.raw);
  }
  return { kind: labels[kind] ?? labelize(kind), detail, ids: raw.join(" · ") };
}

function pinLabel(pin: Record<string, unknown>): string {
  if (pin.kind === "system" && typeof pin.system === "string") return labelize(pin.system);
  if (pin.kind === "page") return "Page";
  return "Pin";
}

function deltaLine(delta: Record<string, unknown>): string {
  const kind = typeof delta.kind === "string" ? labelize(delta.kind) : "Change";
  const amount = typeof delta.amount === "number" ? delta.amount.toLocaleString() : "";
  const currency = typeof delta.currency === "string" ? delta.currency : "";
  const when = typeof delta.date === "string" ? textOf(delta.date, "date", { goalName: () => null, domainName: (slug) => slug }) : "";
  return [kind, [amount, currency].filter(Boolean).join(" "), when].filter(Boolean).join(" · ");
}

function rowsFrom(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  mode: "diff" | "after" | "before",
  labels?: { before?: CellLabelMap; after?: CellLabelMap; columns?: ColumnNameMap },
): ChangeRow[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const source of [after, before]) {
    if (!source) continue;
    for (const key of Object.keys(source)) {
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }
  return keys.map((key) => {
    const hasBefore = before != null && key in before;
    const hasAfter = after != null && key in after;
    const beforeValue = hasBefore ? before[key] : undefined;
    const afterValue = hasAfter ? after[key] : undefined;
    // A cell the proposal drops while it was already empty is not a change. A
    // row write is a full replace, so empty cells are simply absent from the new
    // set: without this every null column reads as "- -> -" and the operator has
    // to hunt through the table for the one field that actually moved.
    const bothEmpty = isEmpty(beforeValue) && isEmpty(afterValue);
    const changed =
      mode !== "diff" ||
      (!bothEmpty && (!hasBefore || !hasAfter || !sameValue(beforeValue, afterValue)));
    return {
      key,
      before: beforeValue,
      after: afterValue,
      changed,
      keyLabel: labels?.columns?.[key] ?? null,
      beforeLabel: labels?.before?.[key] ?? null,
      afterLabel: labels?.after?.[key] ?? null,
    };
  });
}

/**
 * A field whose value is prose, not a token. Its before and after are compared
 * line by line (and word by word inside a changed pair), because printing the
 * two paragraphs side by side asked the operator to find the edit themselves.
 */
const PROSE_FIELDS = new Set([
  "bodyMarkdown",
  "summary",
  "definitionOfDone",
  "stateNote",
  "markdown",
  "text",
]);

function isProseChange(key: string, before: unknown, after: unknown): boolean {
  const strings = [before, after].filter((value): value is string => typeof value === "string");
  if (strings.length === 0) return false;
  if (PROSE_FIELDS.has(key)) return true;
  return strings.some((value) => value.includes("\n") || value.length > 120);
}

/** The card's one-line explainer: what each changed field becomes. */
function describeChanges(rows: ChangeRow[], lookups: Lookups): string {
  if (rows.length === 0) return "No field would change.";
  const parts = rows.map((row) => describeChange(row, lookups));
  if (parts.length <= 2) return `${parts.join("; ")}.`;
  return `${rows.length} fields change — ${parts.slice(0, 2).join("; ")}, and ${parts.length - 2} more.`;
}

function describeChange(row: ChangeRow, lookups: Lookups): string {
  const label = FIELD_LABELS[row.key] ?? labelForName(row.key, row.keyLabel);
  if (isProseChange(row.key, row.before, row.after)) {
    const diff = lineDiff(typeof row.before === "string" ? row.before : "", typeof row.after === "string" ? row.after : "");
    const counts: string[] = [];
    if (diff.added > 0) counts.push(`${diff.added} line${diff.added === 1 ? "" : "s"} added`);
    if (diff.removed > 0) counts.push(`${diff.removed} removed`);
    return counts.length > 0 ? `${label}: ${counts.join(", ")}` : `${label}: reworded`;
  }
  // A list of plain values says which ones moved — "adds meditation" is the
  // change, "7 items → 8 items" is only its shape.
  const beforeList = row.before;
  const afterList = row.after;
  if (isPlainList(beforeList) && isPlainList(afterList)) {
    const added = afterList.filter((value) => !beforeList.includes(value));
    const removed = beforeList.filter((value) => !afterList.includes(value));
    if (added.length > 0 && removed.length === 0) {
      return `${label}: adds ${listWords(added.map(String))}`;
    }
    if (removed.length > 0 && added.length === 0) {
      return `${label}: removes ${listWords(removed.map(String))}`;
    }
  }
  // A relation's label is the readable face of a cell; the id behind it is not
  // something the one-line summary may print.
  const before = row.beforeLabel ?? summaryValue(row.before, row.key, lookups);
  const after = row.afterLabel ?? summaryValue(row.after, row.key, lookups);
  return `${label}: ${before} → ${after}`;
}

function isPlainList(value: unknown): value is (string | number)[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => typeof entry === "string" || typeof entry === "number")
  );
}

/** "a", "a and b", "a, b and c" — capped so the one line stays one line. */
function listWords(values: string[]): string {
  const shown = values.slice(0, 3).map((value) => (value.length > 24 ? `${value.slice(0, 23)}…` : value));
  if (shown.length < values.length) shown.push(`and ${values.length - 3} more`);
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** A value as one short line of prose; the diff below it carries the rest. */
function summaryValue(value: unknown, field: string, lookups: Lookups): string {
  if (isEmpty(value)) return "empty";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    if (field === "horizonMonths") return `${value} months`;
    if (field === "progress") return `${value}%`;
    return value.toLocaleString();
  }
  if (typeof value === "string") {
    const shown = textOf(value, field, lookups);
    return shown.length > 32 ? `${shown.slice(0, 31)}…` : shown;
  }
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? "item" : "items"}`;
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([, entry]) => !isEmpty(entry));
    return entries.length === 0 ? "empty" : `${entries.length} ${entries.length === 1 ? "value" : "values"}`;
  }
  return "changed";
}

type DiffSegment = { kind: "same" | "add" | "del"; text: string };
type DiffOp = { kind: "same" | "add" | "del"; text: string; segments?: DiffSegment[] };
type DiffLineView = {
  kind: "same" | "add" | "del";
  text: string;
  before: number | null;
  after: number | null;
  segments?: DiffSegment[];
};
type DiffBlock = { kind: "lines"; lines: DiffLineView[] } | { kind: "gap"; lines: DiffLineView[] };

/** Above this the LCS table costs more than the diff is worth; fall back to a coarse one. */
const DIFF_CELL_BUDGET = 400_000;
/** Lines of unchanged prose kept around each edit before it is folded away. */
const DIFF_CONTEXT = 2;

/**
 * A line diff of two prose bodies, in the shape a code diff is read in: the
 * lines that went, the lines that came, and the pairs refined down to the words
 * that actually moved. Nothing here throws on odd input: a markdown body that is
 * huge, unparseable or empty still draws something the operator can answer.
 */
function lineDiff(beforeText: string, afterText: string): {
  blocks: DiffBlock[];
  added: number;
  removed: number;
} {
  const beforeLines = splitDiffLines(beforeText);
  const afterLines = splitDiffLines(afterText);
  const ops = refineChangedPairs(sequenceOps(beforeLines, afterLines));

  let beforeNo = 0;
  let afterNo = 0;
  let added = 0;
  let removed = 0;
  const rows: DiffLineView[] = ops.map((op) => {
    if (op.kind === "add") added += 1;
    if (op.kind === "del") removed += 1;
    return {
      kind: op.kind,
      text: op.text,
      segments: op.segments,
      before: op.kind === "add" ? null : ++beforeNo,
      after: op.kind === "del" ? null : ++afterNo,
    };
  });

  return { blocks: foldUnchanged(rows), added, removed };
}

function splitDiffLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, "\n");
  return normalized.length === 0 ? [] : normalized.split("\n");
}

/** A longest-common-subsequence diff over two token lists. */
function sequenceOps(a: string[], b: string[]): DiffOp[] {
  if (a.length * b.length > DIFF_CELL_BUDGET) {
    // Too big to table: keep the shared head and tail, and treat the middle as
    // one replacement. A body this long is rare, and a coarse diff still names
    // the lines that moved.
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
    let tail = 0;
    while (
      tail < a.length - head &&
      tail < b.length - head &&
      a[a.length - 1 - tail] === b[b.length - 1 - tail]
    ) {
      tail += 1;
    }
    return [
      ...a.slice(0, head).map((text) => ({ kind: "same" as const, text })),
      ...a.slice(head, a.length - tail).map((text) => ({ kind: "del" as const, text })),
      ...b.slice(head, b.length - tail).map((text) => ({ kind: "add" as const, text })),
      ...a.slice(a.length - tail).map((text) => ({ kind: "same" as const, text })),
    ];
  }

  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ kind: "del", text: a[i] });
      i += 1;
    } else {
      ops.push({ kind: "add", text: b[j] });
      j += 1;
    }
  }
  while (i < a.length) ops.push({ kind: "del", text: a[i++] });
  while (j < b.length) ops.push({ kind: "add", text: b[j++] });
  return ops;
}

/**
 * Pair each replaced line with the line that replaced it and mark the words that
 * moved, so a paragraph with one inserted clause reads as that clause rather
 * than as a paragraph swapped for a nearly identical one.
 */
function refineChangedPairs(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].kind !== "del") {
      out.push(ops[i]);
      i += 1;
      continue;
    }
    let dels = 0;
    while (i + dels < ops.length && ops[i + dels].kind === "del") dels += 1;
    let adds = 0;
    while (i + dels + adds < ops.length && ops[i + dels + adds].kind === "add") adds += 1;
    const pairs = Math.min(dels, adds);
    const wordPairs = Array.from({ length: pairs }, (_, k) =>
      wordSegments(ops[i + k].text, ops[i + dels + k].text),
    );
    for (let k = 0; k < dels; k += 1) {
      out.push({ ...ops[i + k], segments: wordPairs[k]?.before });
    }
    for (let k = 0; k < adds; k += 1) {
      out.push({ ...ops[i + dels + k], segments: wordPairs[k]?.after });
    }
    i += dels + adds;
  }
  return out;
}

/** Word tokens keep their whitespace, so the rendered line reads as written. */
function wordSegments(beforeLine: string, afterLine: string): {
  before: DiffSegment[];
  after: DiffSegment[];
} {
  const ops = sequenceOps(tokenize(beforeLine), tokenize(afterLine));
  const before: DiffSegment[] = [];
  const after: DiffSegment[] = [];
  for (const op of ops) {
    if (op.kind === "same") {
      pushSegment(before, "same", op.text);
      pushSegment(after, "same", op.text);
    } else if (op.kind === "del") {
      pushSegment(before, "del", op.text);
    } else {
      pushSegment(after, "add", op.text);
    }
  }
  return { before, after };
}

function tokenize(line: string): string[] {
  return line.split(/(\s+)/).filter((token) => token.length > 0);
}

function pushSegment(into: DiffSegment[], kind: DiffSegment["kind"], text: string): void {
  const last = into[into.length - 1];
  if (last && last.kind === kind) last.text += text;
  else into.push({ kind, text });
}

/** Show each edit with a little context, and fold the prose between edits away. */
function foldUnchanged(rows: DiffLineView[]): DiffBlock[] {
  const keep = new Array<boolean>(rows.length).fill(false);
  rows.forEach((row, index) => {
    if (row.kind === "same") return;
    const from = Math.max(0, index - DIFF_CONTEXT);
    const to = Math.min(rows.length - 1, index + DIFF_CONTEXT);
    for (let at = from; at <= to; at += 1) keep[at] = true;
  });

  // A body with no edit at all keeps its first lines rather than folding every
  // line away behind a disclosure.
  if (!keep.some(Boolean)) {
    return rows.length === 0
      ? []
      : [{ kind: "lines", lines: rows.slice(0, DIFF_CONTEXT * 2 + 1) }];
  }

  const blocks: DiffBlock[] = [];
  let index = 0;
  while (index < rows.length) {
    const at = index;
    const kept = keep[at];
    const lines: DiffLineView[] = [];
    while (index < rows.length && keep[index] === kept) lines.push(rows[index++]);
    blocks.push({ kind: kept ? "lines" : "gap", lines });
  }
  return blocks;
}

function textOf(value: string, field: string, lookups: Lookups): string {
  if (field === "goalId") return lookups.goalName(value) ?? shortId(value);
  if (field === "domainSlug" || field === "domain") return lookups.domainName(value);
  if (field === "status" || field === "priority") return labelize(value);
  if (MAP_COLORS.has(value) && (field === "color" || field === "")) return value;
  if (looksLikeTimestamp(value)) return formatIso(value);
  if (isUuid(value)) return shortId(value);
  return value;
}

function ColorValue({ value }: { value: string }) {
  return (
    <span className="decision-color">
      <span className="decision-swatch" data-map-color={value} aria-hidden="true" />
      {labelize(value)}
    </span>
  );
}

function plain(value: unknown): string {
  if (isEmpty(value)) return "";
  if (typeof value === "string") return looksLikeTimestamp(value) ? formatIso(value) : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringMap(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function isItem(value: unknown): value is { id: string; text: string; priority?: string } {
  return isRecord(value) && typeof value.text === "string";
}

function isEmpty(value: unknown): boolean {
  return value == null || value === "";
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function shortId(value: string): string {
  return isUuid(value) ? `${value.slice(0, 8)}…` : value;
}

function looksLikeTimestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(?:[T\s]|$)/.test(value);
}

function formatIso(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  if (value.length <= 10) return date.toLocaleDateString(undefined, { dateStyle: "medium" });
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * A field key's human face. The read path supplies the column's own name beside
 * the id; a name written in ordinary lower-case prose ("date", "due_date") is
 * labelized the way an id would be, while a name the operator already cased
 * ("iPhone", "Due Date") is left exactly as written. Without a name, the key is
 * the best we have — an id, and the card labels it as one.
 */
function labelForName(key: string, name?: string | null): string {
  const trimmed = name?.trim();
  if (!trimmed || trimmed === key) return labelize(key);
  if (/^[a-z0-9][a-z0-9 _-]*$/.test(trimmed)) return labelize(trimmed);
  return trimmed;
}

function labelize(key: string): string {
  if (isUuid(key)) return shortId(key);
  const spaced = key
    .replace(/[_-]+/g, " ")
    .replace(/:/g, " · ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  if (!spaced) return key;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function firstLine(text: string): string {
  const line = text
    .split("\n")
    .map((part) => part.trim())
    .find(Boolean);
  if (!line) return "";
  return line.length > 96 ? `${line.slice(0, 93)}…` : line;
}
