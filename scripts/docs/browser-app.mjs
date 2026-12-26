/**
 * Runs the app in a browser without Tauri, for the screenshots of the documentation.
 *
 * The frontend comes from the Vite dev server. The commands it sends to Tauri are answered
 * here: SQL runs on an in-memory SQLite database that is built with the app's own migrations,
 * file dialogs return a name without opening, and saved files are kept in `savedFiles`.
 */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

function createDatabase() {
  const source = readFileSync(`${root}src-tauri/src/db.rs`, "utf-8");
  const migrations = source.slice(0, source.indexOf("pub async fn reconcile_migrations"));
  const db = new DatabaseSync(":memory:");
  for (const [, sql] of migrations.matchAll(/\bsql: "([^"]*)"/g)) db.exec(sql);
  return db;
}

/** Starts the dev server. Close it with `server.close()`. */
export async function startServer() {
  const server = await createServer({
    root,
    logLevel: "error",
    server: { port: 1430, hmr: false },
  });
  await server.listen();
  return { server, url: server.resolvedUrls.local[0] };
}

/**
 * Prepares a Playwright page: every `goto` afterwards finds a working app. `openFile` answers
 * the dialog that opens a file with the path and content of that file.
 */
export async function connectApp(page) {
  const db = createDatabase();
  const savedFiles = new Map();
  let fileToOpen = null;
  const commands = {
    "plugin:sql|load": ({ db: name }) => name,
    "plugin:sql|select": ({ query, values }) => db.prepare(query).all(...values),
    "plugin:sql|execute": ({ query, values }) => {
      const { changes, lastInsertRowid } = db.prepare(query).run(...values);
      return [changes, Number(lastInsertRowid)];
    },
    "plugin:dialog|save": ({ options }) => options.defaultPath,
    "plugin:dialog|open": () => fileToOpen?.path ?? null,
    "plugin:fs|read_text_file": () => [...Buffer.from(fileToOpen.content)],
    // The app looks for updates when it starts and finds none
    "plugin:updater|check": () => null,
    save_file: ({ path, data }) => void savedFiles.set(path, Buffer.from(data)),
  };
  await page.exposeFunction("answerTauri", (command, args) => {
    if (!commands[command]) throw new Error(`Unknown command ${command}`);
    return commands[command](args) ?? null;
  });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args = {}) => window.answerTauri(command, args),
      transformCallback: () => 0,
    };
    // The generation draws random numbers: with a fixed start, every run gives the same timetable
    let state = 20260801;
    Math.random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
  return { savedFiles, openFile: (path, content) => (fileToOpen = { path, content }) };
}

/** Creates the example school with the same functions the forms of the app use. */
export async function createSchool(page, school) {
  await page.evaluate(async ({ classes, subjects, teachers }) => {
    const db = await import("/src/services/database.ts");
    const classIds = {};
    for (const cls of classes) classIds[cls.name] = await db.createClass(cls);
    const toClasses = (names = []) => names.map((name) => classIds[name]);

    const subjectIds = {};
    const toSubjects = (names = []) => names.map((name) => subjectIds[name]);
    const toSubject = ({ name, hours, activityIn = [], preferDoubleIn = [], ...rules }) => ({
      name,
      category: "minor",
      allowed_days: [1, 2, 3, 4, 5],
      allowed_slots: [],
      no_double_periods: false,
      no_double_staffing: false,
      no_repeat_per_day: false,
      must_be_boundary: false,
      no_parallel_classes: false,
      ...rules,
      grade_configs: Object.entries(hours).map(([grade, hours_per_week]) => ({
        grade_level: Number(grade),
        hours_per_week,
        category_override: activityIn.includes(Number(grade)) ? "activity" : undefined,
        prefer_double_periods: preferDoubleIn.includes(Number(grade)),
      })),
      no_parallel_subject_ids: [],
      coupled_class_ids: toClasses(rules.coupled),
      excluded_class_ids: toClasses(rules.excluded),
      parallel_partner_subject_ids: toSubjects(rules.partners),
    });
    // Partners have to exist first, so they come earlier in the list
    for (const subject of subjects)
      subjectIds[subject.name] = await db.createSubject(toSubject(subject));

    const teacherIds = {};
    for (const {
      name,
      abbreviation,
      hours,
      ownClass,
      subjects: allowed = {},
      ...rest
    } of teachers) {
      const [first_name, last_name] = name.split(" ");
      const training = rest.training ?? [];
      teacherIds[abbreviation] = await db.createTeacher({
        first_name,
        last_name,
        abbreviation,
        hours_per_week: hours,
        is_class_teacher: !!ownClass,
        own_class_id: ownClass ? classIds[ownClass] : null,
        has_free_day: !!rest.freeDays,
        free_days: rest.freeDays ?? [],
        has_free_slots: !!rest.freeSlots,
        free_slots: rest.freeSlots ?? [],
        additional_duty_name: rest.reduction?.reason ?? null,
        additional_duty_hours: rest.reduction?.hours ?? 0,
        allowed_subjects: Object.entries(allowed).map(([subject, names]) => ({
          subject_id: subjectIds[subject],
          class_ids: toClasses(names),
        })),
        forbidden_subject_ids: toSubjects(rest.forbidden),
        is_trainee: training.length > 0,
        training_subjects: training.map((t) => ({
          subject_id: subjectIds[t.subject],
          mentor_teacher_id: teacherIds[t.mentor],
          substitute_teacher_id: t.substitute ? teacherIds[t.substitute] : null,
          independent_hours: t.independent,
          observation_hours: t.observation,
          observation_teacher_ids: [],
          guided_hours: t.guided,
          independent_class_ids: toClasses(t.classes),
        })),
      });
    }
  }, school);
}
