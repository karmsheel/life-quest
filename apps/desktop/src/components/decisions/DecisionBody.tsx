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
          {target.kit === "career" ? "Install the Career kit." : "Install the Finance kit."}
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
  const changeLead =
    mode === "diff"
      ? changed.length === 0
        ? `${sentence} No field would change.`
        : `${sentence} ${changed.length} ${changed.length === 1 ? "field" : "fields"} would change.`
      : sentence;

  if (visible.length === 0) {
    return <p className="decision-lead">{changeLead}</p>;
  }

  return (
    <section className="decision-section">
      <p className="decision-lead">{changeLead}</p>
      <div className="decision-change">
        <table className="decision-fields">
          <thead>
            <tr>
              <th scope="col">Field</th>
              {mode !== "after" ? <th scope="col">Now</th> : null}
              {mode !== "before" ? <th scope="col">Proposed</th> : null}
            </tr>
          </thead>
          <tbody>
            {(mode === "diff" ? changed : visible).map((row) => (
              <ChangeRowView key={row.key} row={row} mode={mode} lookups={lookups} />
            ))}
          </tbody>
        </table>
        {unchanged.length > 0 ? (
          <details className="decision-unchanged">
            <summary>
              {unchanged.length} unchanged {unchanged.length === 1 ? "field" : "fields"}
            </summary>
            <table className="decision-fields">
              <tbody>
                {unchanged.map((row) => (
                  <ChangeRowView key={row.key} row={row} mode={mode} lookups={lookups} />
                ))}
              </tbody>
            </table>
          </details>
        ) : null}
      </div>
    </section>
  );
}

function ChangeRowView({
  row,
  mode,
  lookups,
}: {
  row: ChangeRow;
  mode: "diff" | "after" | "before";
  lookups: Lookups;
}) {
  return (
    <tr className={mode === "diff" && row.changed ? "decision-row--changed" : undefined}>
      <th
        scope="row"
        className="decision-fields__name"
        title={row.keyLabel && row.keyLabel !== row.key ? row.key : undefined}
      >
        {FIELD_LABELS[row.key] ?? labelForName(row.key, row.keyLabel)}
      </th>
      {mode !== "after" ? (
        <td className={mode === "diff" && row.changed ? "decision-value--was" : undefined}>
          <ValueView
            value={row.before}
            field={row.key}
            lookups={lookups}
            label={row.beforeLabel}
          />
        </td>
      ) : null}
      {mode !== "before" ? (
        <td className={mode === "diff" && row.changed ? "decision-value--now" : undefined}>
          <ValueView
            value={row.after}
            field={row.key}
            lookups={lookups}
            label={row.afterLabel}
          />
        </td>
      ) : null}
    </tr>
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
