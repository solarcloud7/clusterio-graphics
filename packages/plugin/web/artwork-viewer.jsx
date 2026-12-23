import {useEffect, useState} from "react";
import {Alert, Button, Segmented, Spin, Typography} from "antd";
import {assess} from "./evidence.js";
import {bytes as formatBytes, count, marks, stateNames} from "./format.js";

const {Text} = Typography;

function Checks({title, rows}) {
  return <section className="al-checks" aria-label={title}>
    <h4>{title}</h4>
    <dl>{rows.map(({key, label, state, value, note}) => <div key={key} data-check={key} data-state={state}>
      <dt>{label}</dt>
      <dd className="al-value">{value}</dd>
      <dd className="al-status"><span aria-hidden="true">{marks[state]}</span> {stateNames[state]}</dd>
      {note && <dd className="al-note">{note}</dd>}
    </div>)}</dl>
  </section>;
}

function Evidence({read, evidence: {state, summary, service, browser}}) {
  return <section className="al-evidence" data-state={state} aria-label="Evidence for the latest read">
    <div className="al-verdict" role="status">
      <strong><span aria-hidden="true">{marks[state]}</span> {stateNames[state]}</strong>
      <span>{summary}</span>
      {read.at && <time dateTime={read.at.toISOString()}>Read {read.attempt} at {read.at.toLocaleTimeString()}</time>}
    </div>
    <details>
      <summary>How this read was checked</summary>
      <div className="al-groups">
        <Checks title="Service work for this read" rows={service}/>
        <Checks title="Delivery to this page" rows={browser}/>
      </div>
      <p>Your browser decodes the PNG to display it. That isn't service work and isn't counted here.</p>
    </details>
  </section>;
}

function Original({read, actual, onDisplay}) {
  const [url, setUrl] = useState();
  const {bytes, file} = read;
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([bytes], {type: "image/png"}));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes]);
  // Fit always enlarges images this small, so keep their pixels crisp.
  const small = Math.max(file.width, file.height) <= 128;
  return url && <img src={url} alt={file.path} className={(actual ? "al-actual" : "al-fit") + (small ? " al-small" : "")}
    onLoad={({target}) => onDisplay({width: target.naturalWidth, height: target.naturalHeight})}
    onError={() => onDisplay({width: 0, height: 0})}/>;
}

function Stage({read, actual, onDisplay}) {
  if (read.status === "reading") return <Spin/>;
  if (read.status === "received" && read.display?.width !== 0) {
    return <Original key={read.serial} read={read} actual={actual} onDisplay={onDisplay}/>;
  }
  const message = {
    unsupported: "This PNG is unsupported or invalid and can't be shown.",
    failed: "No image to show. The latest read failed.",
    received: "The bytes arrived, but this browser couldn't decode them as an image.",
  }[read.status];
  return <Alert type={read.status === "unsupported" ? "warning" : "error"} showIcon message={message}/>;
}

export function ArtworkViewer({read, source, onFetch, onDisplay, onBack}) {
  const [view, setView] = useState("Fit");
  const {file, status} = read;
  const evidence = assess(read);
  const slash = file.path.lastIndexOf("/") + 1;
  return <article className="al-viewer" aria-label="Selected artwork">
    <Button className="al-back" onClick={onBack}>Back to files</Button>
    <header>
      <h3>{file.path.slice(slash)}</h3>
      <span className="al-state" data-state={evidence.state}>
        <span aria-hidden="true">{marks[evidence.state]}</span> {stateNames[evidence.state]}</span>
      <Segmented options={["Fit", "Actual size"]} value={view} onChange={setView} aria-label="Image size"/>
      <Button type="primary" onClick={onFetch} disabled={status === "unsupported"}
        loading={status === "reading"} aria-label="Fetch again" aria-busy={status === "reading"}>
        Fetch again
      </Button>
    </header>
    <div className="al-stage" tabIndex={0} role="region" aria-label="Image preview">
      <Stage read={read} actual={view === "Actual size"} onDisplay={onDisplay}/>
    </div>
    <dl className="al-facts">
      <div><dt>Path</dt><dd><Text copyable data-fact="path">{file.path}</Text></dd></div>
      <div><dt>Dimensions</dt><dd data-fact="dimensions">
        {file.width && file.height ? count(file.width) + " × " + count(file.height) + " px" : "Unknown"}</dd></div>
      <div><dt>Size</dt><dd data-fact="size">{formatBytes(file.size)}</dd></div>
      <div><dt>SHA-256</dt><dd><Text copyable code data-fact="sha256">{file.sha256}</Text></dd></div>
      <div><dt>Source</dt><dd>{source.name} {source.version}</dd></div>
      <div><dt>Source digest</dt><dd><Text copyable code data-fact="source">{source.id}</Text></dd></div>
    </dl>
    <Evidence read={read} evidence={evidence}/>
  </article>;
}
