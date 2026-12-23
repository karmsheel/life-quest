import type { LucideIcon } from "lucide-react";
import {
  Blocks,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  ChartNoAxesColumn,
  ClipboardList,
  Clock,
  Compass,
  Database,
  FileStack,
  FileText,
  FolderKanban,
  Goal,
  Image as ImageIcon,
  Inbox,
  Map,
  Puzzle,
  NotebookPen,
  ScrollText,
  User,
  Sparkles,
  Target,
  Telescope,
  Users,
  WandSparkles,
  Waypoints,
  Zap,
} from "lucide-react";
import type { WingId } from "./wing.ts";

/**
 * One page inside a rail group: drawn under its parent row while the group is
 * open, and reachable only through it.
 *
 * A sub-page is not a section of the rail — it has no divider and no pin of its
 * own — so it carries only what the row needs to be drawn and to be read out:
 * where it goes, what it is called, and the mark it wears.
 */
export type NavSubItem = {
  id: string;
  href: string;
  label: string;
  icon: LucideIcon;
};

export type NavItem = {
  id: string;
  href: string;
  label: string;
  icon: LucideIcon;
  section?: "main" | "governance";
  wing?: WingId;
  /**
   * The pages this row holds, when the row is a section rather than a page.
   *
   * A row with children is drawn as a group: the row itself still opens the
   * page at its `href` (Documents opens the library), and the chevron beside it
   * folds the pages that live inside that page's space in and out. The first
   * child is the first page the section holds.
   */
  children?: NavSubItem[];
  /**
   * What the row is called to a screen reader and on hover, when the label
   * alone would name it twice. The visible label stays the short one the rail
   * has room for.
   */
  title?: string;
  /**
   * Where the row sits on the rail.
   *
   * `bottom` is the governed shelf: Notebox, Decisions, Daily Journal,
   * Automations and Customizations, cordoned above the Log. `footer` is the Log itself — the one
   * row that closes the rail — so the shelf can carry a divider above it without
   * counting the Log as one of its entries.
   */
  pin?: "top" | "bottom" | "footer";
};

/** Home: Dashboard, Data, Pages, Documents (a section: the library, the Daily Journal and About Me inside it), Agents, Library, Skills. Define: Dream, Vision, Ideal State. Plan: Goals, Life Map, Blueprints. Act: Projects, Daily Schedule, Task Manager. Review: Daily, Weekly, Monthly, Quarterly, Yearly, Analytics. Bottom shelf: Notebox, Decisions, Daily Journal (focus mode), Automations, Customizations. Footer: Log. */
export const NAV_ITEMS: NavItem[] = [
  {
    id: "chain",
    href: "/chain",
    label: "Notebox",
    icon: Inbox,
    section: "main",
    pin: "bottom",
  },
  {
    id: "decisions",
    href: "/decisions",
    label: "Decisions",
    icon: ClipboardList,
    section: "governance",
    pin: "bottom",
  },
  {
    // The shelf's Daily Journal row is the *day*, not the library, and it is
    // quick access rather than navigation: its address (`/notes/focus`) is a
    // sheet path, so pressing it opens today's page of paper over whatever page
    // the operator is already reading, and closing the sheet hands that page
    // back untouched. The full journal — the editor, the pager and the earlier
    // notes — lives in the Documents group under Home (see `documents` below),
    // and remains reachable there; the shelf must never take the operator to it
    // on the way to writing today.
    //
    // The `id` stays "note": stored rail preferences and pinned shelves resolve
    // rows by id, so renaming it would forget where every operator had put this
    // row. The label and accessible name are what the operator reads.
    id: "note",
    href: "/notes/focus",
    label: "Daily Journal",
    title: "Daily Journal — today's note, as a quick sheet",
    icon: NotebookPen,
    section: "governance",
    pin: "bottom",
  },
  {
    // Directly under Daily Journal: the shelf of one-click jobs that read a page
    // and open a chat with the agent. The Daily Journal's "Analyze note" is the
    // first of them.
    id: "automations",
    href: "/automations",
    label: "Automations",
    icon: WandSparkles,
    section: "governance",
    pin: "bottom",
  },
  {
    // Directly under Automations: the workshop where the data-only
    // customisation files are selected, switched on or off, edited and created.
    // It is governance like the shelf above it — the look of the app belongs to
    // the operator, not to a wing.
    //
    // The row reads "Customizations" and links to `/customizations`, but its
    // `id` stays "extensions" on purpose: stored rail preferences and pinned
    // shelves resolve rows by id, so renaming it here would forget where every
    // existing operator had put this row (or drop it from a pin). The id is an
    // address for saved state, not the label the operator reads.
    id: "extensions",
    href: "/customizations",
    label: "Customizations",
    icon: Puzzle,
    section: "governance",
    pin: "bottom",
  },
  {
    // The rail row wears the mark a built-in card's heading wears (BuiltInBadge):
    // the Dashboard is the pin board, so its icon is the board's own badge, not
    // the house glyph it used to carry.
    id: "dashboard",
    href: "/home",
    label: "Dashboard",
    icon: Blocks,
    section: "main",
    wing: "home",
  },
  {
    id: "data",
    href: "/data",
    label: "Databases",
    icon: Database,
    section: "main",
    wing: "home",
  },
  {
    id: "pages",
    href: "/pages",
    label: "Pages",
    icon: FileStack,
    section: "main",
    wing: "home",
  },
  {
    // Home's Documents row is now a section rather than one page: the row still
    // opens the library at `/documents`, and the pages written inside the
    // library's space hang under it. The Daily Journal is the first of them —
    // the day's own page, with the editor, the pager and the earlier notes that
    // the shelf's focus row leaves behind.
    id: "documents",
    href: "/documents",
    label: "Documents",
    icon: FileText,
    section: "main",
    wing: "home",
    children: [
      {
        id: "daily-journal",
        href: "/documents/daily-journal",
        label: "Daily Journal",
        icon: NotebookPen,
      },
      {
        // Under the Daily Journal: the operator's own note, the one the
        // companion reads on every turn. It is a document rather than a
        // setting — somewhere it can be written at length — so it lives in the
        // library's space instead of behind a Settings tab.
        id: "about-me",
        href: "/documents/about-me",
        label: "About Me",
        icon: User,
      },
    ],
  },
  {
    id: "personnel",
    href: "/personnel",
    label: "Agents",
    icon: Users,
    section: "main",
    wing: "home",
  },
  {
    // The vault's one asset store: the pictures a vision is made of, the PDFs
    // and documents the operator keeps, the recordings and the links — and the
    // one document they are written beside. Under Home, not Define: the library
    // is part of what the operator already has, not part of what they define.
    // `id` stays "images" so a saved rail pin keeps pointing here.
    id: "images",
    href: "/library",
    label: "Library",
    icon: ImageIcon,
    section: "main",
    wing: "home",
  },
  {
    // The career book moved from Plan to Home: skills are what the operator
    // already has, beside the Library and the Documents they keep.
    id: "skills",
    href: "/skills",
    label: "Skills",
    icon: Waypoints,
    section: "main",
    wing: "home",
  },
  {
    id: "dream",
    href: "/dream",
    label: "Dream",
    icon: Sparkles,
    section: "main",
    wing: "define",
  },
  {
    id: "vision",
    href: "/vision",
    label: "Vision",
    icon: Telescope,
    section: "main",
    wing: "define",
  },
  {
    // Not doctrine: the operator's own titled documents, as many as they think
    // of. Beside Dream and Vision because that is where the future is defined.
    id: "ideal-state",
    href: "/ideal-state",
    label: "Ideal State",
    icon: Compass,
    section: "main",
    wing: "define",
  },
  {
    id: "goals",
    href: "/goals",
    label: "Goals",
    icon: Goal,
    section: "main",
    wing: "plan",
  },
  {
    id: "chart",
    href: "/chart",
    label: "Life Map",
    icon: Map,
    section: "main",
    wing: "plan",
  },
  {
    id: "track",
    href: "/blueprints",
    label: "Blueprints",
    icon: Target,
    section: "main",
    wing: "plan",
  },
  {
    // Execute's first row: a project is the unit of work the operator is
    // actually carrying, so it sits ahead of the schedule and the dispatch page.
    id: "projects",
    href: "/projects",
    label: "Projects",
    icon: FolderKanban,
    section: "main",
    wing: "execute",
  },
  {
    id: "schedule",
    href: "/daily",
    label: "Daily Schedule",
    icon: Clock,
    section: "main",
    wing: "execute",
  },
  {
    // The task board itself: what to do next, and what the agents are doing
    // about it. The row's id stays "act" — that is the wing's own name in the
    // loop, and it keeps stored paths and settings resolving.
    id: "act",
    href: "/act",
    label: "Task Manager",
    icon: Zap,
    section: "main",
    wing: "execute",
  },
  {
    id: "daily",
    href: "/review/daily",
    label: "Daily",
    icon: Calendar,
    section: "main",
    wing: "review",
  },
  {
    id: "weekly",
    href: "/review/weekly",
    label: "Weekly",
    icon: CalendarDays,
    section: "main",
    wing: "review",
  },
  {
    id: "monthly",
    href: "/review/monthly",
    label: "Monthly",
    icon: CalendarRange,
    section: "main",
    wing: "review",
  },
  {
    id: "quarterly",
    href: "/review/quarterly",
    label: "Quarterly",
    icon: CalendarClock,
    section: "main",
    wing: "review",
  },
  {
    id: "yearly",
    href: "/review/yearly",
    label: "Yearly",
    icon: CalendarCheck,
    section: "main",
    wing: "review",
  },
  {
    // The Review wing's one non-cadence page. It sits after the cadence ladder
    // because it compares periods rather than opening one: it is review work,
    // but it is not another period to fill. It wears the matrix's mark.
    id: "analytics",
    href: "/review/analytics",
    label: "Analytics",
    icon: ChartNoAxesColumn,
    section: "main",
    wing: "review",
  },
  {
    id: "log",
    href: "/log",
    label: "Log",
    icon: ScrollText,
    section: "governance",
    pin: "footer",
  },
];
