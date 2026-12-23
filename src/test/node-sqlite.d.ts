// The part of node:sqlite the tests use. The types of Node.js are not installed, because
// they would also declare its globals for the code of the app.
declare module "node:sqlite" {
  type Value = null | number | string;

  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      all(...values: Value[]): Record<string, Value>[];
      run(...values: Value[]): { changes: number; lastInsertRowid: number };
    };
  }
}
