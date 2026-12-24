import {useState} from "react";
import {Button, Input, Spin, Tooltip} from "antd";
import {CheckSquareFilled, CloseCircleFilled, FolderOpenOutlined, UserOutlined, WarningFilled} from "@ant-design/icons";
import {when} from "./status-view.js";

const Dot = ({good, children}) => <p className={good ? "al-good" : "al-warning"}><span className="al-dot" aria-hidden="true"/>{children}</p>;

// Test first, and save only an account that works. Clusterio checks who may save it.
function Account({downloads, client, access}) {
  const {account: saved, username: name, accountTestedAt: at, accountError, accountRefused, accountChecking} = downloads;
  const [entering, setEntering] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState();
  const [username, setUsername] = useState(""), [token, setToken] = useState("");
  async function check(account) {
    setBusy(true);
    setError();
    try {
      const reply = await client.checkAccount(account);
      if (reply.error) {
        setError(reply.error);
        if (!account) access.refresh();
      } else {
        if (account) await client.saveAccount(account);
        setToken("");
        setEntering(false);
        access.refresh();
      }
    } catch (failure) { setError(failure.message); }
    setBusy(false);
  }
  // What is known about the saved account counts more than the last answer to this page.
  const problem = accountError ?? (at ? undefined : error);
  const submit = event => {
    event.preventDefault();
    void check({username: username.trim(), token: token.trim()});
  };
  return <section className="al-panel" data-section="account">
    <h3><UserOutlined/>Factorio account</h3>
    {!entering && (saved ? <p className="al-user"><strong>{name ?? "Saved account"}</strong>
      {busy || accountChecking ? <Spin size="small" aria-label="Testing the account"/>
        : accountRefused ? <CloseCircleFilled className="al-failed" role="img" aria-label="This account doesn't work"/>
        : accountError ? <WarningFilled className="al-warning" role="img" aria-label="This account couldn't be tested"/>
        : at && <Tooltip title={"Tested " + when(at, new Date())}><CheckSquareFilled className="al-installed" role="img" aria-label="This account works"/></Tooltip>}</p>
      : <Dot>Needed to download Factorio</Dot>)}
    {!entering && !busy && problem && <p className={accountError && !accountRefused ? "al-warning" : "al-failed"} role="alert">{problem}</p>}
    {entering ? <form className="al-form" onSubmit={submit}>
      <label><span>Factorio username</span>
        <Input aria-label="Factorio username" autoComplete="off" maxLength={256} value={username} onChange={event => setUsername(event.target.value)}/></label>
      <label><span>Factorio token</span>
        <Input.Password aria-label="Factorio token" autoComplete="new-password" maxLength={256} value={token} onChange={event => setToken(event.target.value)}/></label>
      <p className="al-caption">Find your token on your <a href="https://www.factorio.com/profile" target="_blank" rel="noreferrer">Factorio profile page</a>. It isn't your password.</p>
      <div className="al-control"><Button type="primary" htmlType="submit" loading={busy} disabled={!username.trim() || !token.trim()}>Test and save</Button>
        <Button disabled={busy} onClick={() => { setEntering(false); setError(); }}>Cancel</Button></div>
    </form> : <div className="al-control">
      {saved && access.canManage && !accountChecking && (accountError || !at) && <Button loading={busy} onClick={() => check()}>Test again</Button>}
      {access.canConfigure && access.canManage && <Button type={saved ? "default" : "primary"} disabled={busy} onClick={() => { setError(); setEntering(true); }}>{saved ? "Change" : "Add account"}</Button>}
    </div>}
    {entering && error && <p className="al-failed" role="alert">{error}</p>}
  </section>;
}

const example = path => `services:
  controller:
    volumes:
      - factorio-versions:${path}

volumes:
  factorio-versions:
    external: true`;

function Folder({path, client, access, onClose}) {
  const [value, setValue] = useState(path), [busy, setBusy] = useState(false), [error, setError] = useState();
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError();
    try {
      const reply = await client.moveFolder(value.trim());
      if (!reply.error) {
        onClose();
        return void access.refresh();
      }
      setError(reply.error);
    } catch (failure) { setError(failure.message); }
    setBusy(false);
  }
  return <form className="al-form" onSubmit={save}>
    <label><span>Folder on the controller</span>
      <Input aria-label="Folder for Factorio versions" autoComplete="off" maxLength={1024} value={value} onChange={event => setValue(event.target.value)}/></label>
    <p className="al-caption">In Docker, choose a folder that is on a volume. Versions in the old folder stay there and aren't moved.</p>
    <div className="al-control"><Button type="primary" htmlType="submit" loading={busy} disabled={!value.trim() || value.trim() === path}>Save</Button>
      <Button disabled={busy} onClick={onClose}>Cancel</Button></div>
    {error && <p className="al-failed" role="alert">{error}</p>}
  </form>;
}

function Storage({downloads: {storage, problem, blocked, movable}, client, access}) {
  const [moving, setMoving] = useState(false);
  if (!storage) return <section className="al-panel" data-section="storage"><h3><FolderOpenOutlined/>Factorio versions</h3><Dot>{blocked ?? "Kept by the library"}</Dot></section>;
  const {kind, name, path, freeBytes} = storage, lost = kind === "container" || kind === "unnamed";
  return <section className="al-panel" data-section="storage">
    <h3><FolderOpenOutlined/>Factorio versions</h3>
    <Dot good={!lost && !problem}>{problem ? blocked : kind === "volume" ? "Saved on Docker volume " + name : lost ? "Lost when the container is replaced" : "Saved in a folder"}</Dot>
    {moving ? <Folder path={path} client={client} access={access} onClose={() => setMoving(false)}/> : <>
      <p className="al-caption">{path}{freeBytes !== null && " · " + Math.floor(freeBytes / 1e9) + " GB free"}</p>
      {(lost || problem === "read_only") && <details><summary>Use a Docker volume</summary>
        <p>A named volume keeps each version when the container is updated, so it is downloaded only once.</p>
        <p>1. Run <code>docker volume create factorio-versions</code></p>
        <p>2. Add it to your compose file and start the controller again:</p>
        <pre>{example(path)}</pre></details>}
      {problem === "no_xz" && <p className="al-caption">Add the <code>xz-utils</code> package to the controller's image.</p>}
      {movable && access.canManage && access.canConfigure && <div className="al-control"><Button onClick={() => setMoving(true)}>Change</Button></div>}
    </>}
  </section>;
}

export const Connections = ({downloads, ...rest}) => downloads
  ? <div className="al-connections"><Account downloads={downloads} {...rest}/><Storage downloads={downloads} {...rest}/></div> : null;
