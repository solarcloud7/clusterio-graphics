import {isUnread} from "../index.js";
import {plural} from "./format.js";

// Turn one status reply into what the page may claim. Only a confirmed fact
// passes. Anything unknown, unchecked or contradictory stays untested.
const problems = {
  not_configured: ["untested", "The Asset Library isn't ready yet"],
  unreachable: ["failed", "The Asset Library service can't be reached"],
  incompatible: ["failed", "The Asset Library versions don't match"],
  unavailable: ["failed", "The Asset Library couldn't report its status"],
};

export function when(iso, now) {
  const date = new Date(iso), today = date.toDateString() === now.toDateString();
  const time = date.toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
  return today ? "today at " + time : date.toLocaleDateString([], {dateStyle: "medium"}) + " at " + time;
}

const complete = ({state, checked, requiredGaps}) => state === "complete" && checked > 0 && requiredGaps === 0;

function appView({name, coverage}) {
  const {state, checked, requiredGaps, optionalGaps} = coverage;
  if (state === "checking") return {name, state: "pending", label: "Checking"};
  if (state === "untested" || (!checked && !requiredGaps)) return {name, state: "untested", label: "Not checked"};
  const gaps = [requiredGaps && requiredGaps + " required", optionalGaps && optionalGaps + " optional"].filter(Boolean);
  const passed = complete(coverage);
  return {name, state: passed ? "passed" : requiredGaps ? "failed" : "untested",
    label: plural(checked, "image") + " checked, " + (gaps.length ? gaps.join(" and ") + " missing" : "none missing")};
}

export function statusView(status) {
  const code = status.schema !== 1 ? "incompatible" : status.ok ? undefined : status.code;
  if (code) {
    const [state, title] = problems[code] ?? ["failed", "The service reported an unknown problem"];
    return {problem: {state, title, reason: status.reason}};
  }
  return {apps: status.selected?.applications?.map(appView)};
}

export function isActive(status) {
  if (status?.schema !== 1 || !status.ok) return false;
  const phase = status.downloads?.current?.phase;
  return !!status.downloads?.accountChecking || !!phase && !["ready", "failed"].includes(phase) || status.clients.some(client => client.verification === "checking" && !isUnread(client))
    || status.exports?.some(({state}) => state === "working")
    || ["checking", "resolving"].includes(status.selected?.state) || status.selected?.coverage.state === "checking";
}
