// Judge one read from what was reported about it. A missing report stays
// untested. It never becomes a zero, and an earlier success never counts.
const expected = [
  ["reads", "Source reads", 1],
  ["definitionRuns", "Definition runs", 0],
  ["decodes", "Decodes", 0],
  ["transforms", "Transforms", 0],
];

function serviceCheck({status, work}, [key, label, wanted]) {
  if (status === "reading") return {key, label, state: "pending", value: "…"};
  const count = work?.[key];
  if (count === undefined) return {key, label, state: "untested", value: "–",
    note: status === "unsupported" ? "Not requested" : "Not reported"};
  return {key, label, state: count === wanted ? "passed" : "failed", value: count, note: "Expected " + wanted};
}

function delivery({status, browserVerified, display, file}) {
  const integrity = {key: "integrity", label: "Original verified"};
  const recheck = {key: "recheck", label: "Browser recheck", optional: true};
  const shown = {key: "display", label: "Image displayed"};
  if (status === "reading") return [integrity, recheck, shown].map(row => ({...row, state: "pending", value: "…"}));
  if (status !== "received") {
    const failed = status === "failed";
    return [{...integrity, state: failed ? "failed" : "untested", value: failed ? "No" : "–",
      note: failed ? "No verified bytes arrived" : "Not requested"},
    {...recheck, state: "untested", value: "–", note: "Nothing to check"},
    {...shown, state: "untested", value: "–", note: "Nothing to display"}];
  }
  const matches = display && display.width === file.width && display.height === file.height;
  return [
    {...integrity, state: "passed", value: "Yes", note: "SHA-256, service and controller"},
    browserVerified ? {...recheck, state: "passed", value: "Yes", note: "SHA-256, this browser"}
      : {...recheck, state: "untested", value: "–", note: "Needs HTTPS or localhost"},
    !display ? {...shown, state: "pending", value: "…"}
      : {...shown, state: matches ? "passed" : "failed", value: matches ? "Yes" : "No",
        note: display.width ? display.width + " × " + display.height + " px" : "The browser couldn't decode it"},
  ];
}

export function assess(read) {
  const service = expected.map(row => serviceCheck(read, row));
  const browser = delivery(read);
  const required = [...service, ...browser].filter(row => !row.optional);
  const failed = required.filter(row => row.state === "failed");
  let state = "passed", summary = "One source read. No definitions or image processing.";
  if (read.status === "unsupported") {
    state = "untested";
    summary = "This PNG is unsupported or invalid, so no read was requested.";
  } else if (failed.length) {
    state = "failed";
    summary = read.error ? "The original wasn't delivered. Reason: " + read.error : failed.map(row => row.label + ": " + String(row.value).toLowerCase()
      + (row.note ? " (" + row.note.toLowerCase() + ")" : "")).join(". ") + ".";
  } else if (required.some(row => row.state === "pending")) {
    state = "pending";
    summary = "Waiting for a fresh read from the service.";
  } else if (required.some(row => row.state === "untested")) {
    state = "untested";
    summary = "The original arrived, but the service didn't report all of its work.";
  }
  return {state, summary, service, browser};
}
