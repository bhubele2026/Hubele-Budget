// Imported FIRST by every e2e helper that creates or deletes anything: the import itself throws unless the
// database and the base URL are local (see localOnly.ts). No side effect happens before this runs.
import { assertLocalTestTarget } from "./localOnly";

assertLocalTestTarget();
