import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Alert, Button, Empty, Input, Select, Spin, Tabs, theme} from "antd";
import {PageHeader, PageLayout} from "@clusterio/web_ui";
import {ArtworkViewer} from "./artwork-viewer.jsx";
import {useArtworkChanges, useStatus} from "./changes.js";
import {Items} from "./items.jsx";
import {Overview} from "./overview.jsx";
import {count, plural} from "./format.js";
import css from "./artwork-browser.css?inline";

const pageSize = 200;
const kinds = {mod: "Mods", installation: "Installations"};
const group = source => source.kind + "/" + source.name;

// `turn` is another one after every change, and undefined until the page would hear about one.
function useSources(client, turn) {
  const [state, setState] = useState({loading: true, revision: 0});
  const latest = useRef(0);
  // Only a different list replaces the one on the page, so an open folder stays as it is.
  const refresh = useCallback(async () => {
    const request = ++latest.current, isLatest = () => request === latest.current;
    try {
      const sources = await client.listSources();
      if (isLatest()) setState(previous => !previous.loading && !previous.error && JSON.stringify(previous.sources) === JSON.stringify(sources)
        ? previous : {sources, revision: previous.revision + 1});
    } catch (error) { if (isLatest()) setState(previous => ({...previous, loading: false, error: error.message})); }
  }, [client]);
  useEffect(() => {
    if (turn === undefined) return undefined;
    void refresh();
    return () => { latest.current++; };
  }, [refresh, turn]);
  return state;
}

// Folder browsing indexes every path in the background, one metadata page at
// a time. A search only loads the pages somebody asks to see.
function useArtwork(client, id, search, shown, revision) {
  const key = JSON.stringify([id, search, revision]);
  const [state, setState] = useState({});
  const current = state.key === key ? state : {key, files: []};
  const {files, total, error} = current;
  const wanted = search ? shown : Infinity;
  const loading = !!id && !error && (total === undefined || files.length < Math.min(total, wanted));
  useEffect(() => {
    if (!loading) return undefined;
    let live = true;
    const offset = files.length;
    client.listArtwork(id, {search, offset, limit: pageSize}).then(result => {
      if (!live) return;
      if (!result.files.length && offset < result.total) throw new Error("The artwork list ended early.");
      setState({key, files: [...files, ...result.files], total: result.total});
    }).catch(failure => live && setState({key, files, total, error: failure.message}));
    return () => { live = false; };
  }, [client, key, loading, files.length]);
  return {files, total, error, loading, retry: () => setState({key, files, total})};
}

function useRead(client) {
  const [read, setRead] = useState();
  const latest = useRef(0);
  useEffect(() => () => { latest.current++; }, []);
  function open(source, file) {
    const serial = ++latest.current;
    const same = read?.source === source.id && read.file.path === file.path;
    const base = {serial, source: source.id, file, attempt: same ? read.attempt + 1 : 1};
    if (!file.width || !file.height) return setRead({...base, status: "unsupported"});
    const finish = result => {
      if (serial === latest.current) setRead({...base, ...result, at: new Date()});
    };
    setRead({...base, status: "reading"});
    return client.getSourceOriginal(source.id, file).then(
      ({bytes, work, browserVerified}) => finish({status: "received", bytes, work, browserVerified}),
      error => finish({status: "failed", error: error.message}));
  }
  function display(serial, size) {
    setRead(value => value?.serial === serial ? {...value, display: size} : value);
  }
  return [read, open, display];
}

function contents(files, folder) {
  const folders = new Map(), images = [];
  for (const file of files) {
    if (!file.path.startsWith(folder)) continue;
    const rest = file.path.slice(folder.length);
    const slash = rest.indexOf("/");
    if (slash < 0) images.push(file);
    else folders.set(rest.slice(0, slash), (folders.get(rest.slice(0, slash)) ?? 0) + 1);
  }
  return {folders: [...folders].sort(([a], [b]) => a.localeCompare(b)), images};
}

function FolderPath({folder, onOpen}) {
  const parts = folder.split("/").slice(0, -1);
  return <nav className="al-path" aria-label="Folder">
    <button type="button" onClick={() => onOpen("")} aria-current={parts.length ? undefined : "location"}>All files</button>
    {parts.map((part, i) => <span key={i}>
      <span aria-hidden="true">/</span>
      <button type="button" onClick={() => onOpen(parts.slice(0, i + 1).join("/") + "/")}
        aria-current={i === parts.length - 1 ? "location" : undefined}>{part}</button>
    </span>)}
  </nav>;
}

function ImageRow({file, label, selected, onSelect}) {
  return <li><button type="button" className="al-row" onClick={onSelect} aria-current={selected || undefined} title={file.path}>
    <span className="al-name">{label}</span>
    <span className="al-meta">{file.width && file.height ? file.width + " × " + file.height : "Unsupported"}</span>
  </button></li>;
}

function Files({artwork, search, folder, onFolder, shown, onMore, selected, onSelect, listRef}) {
  const {files, total, error, loading, retry} = artwork;
  const {folders, images} = useMemo(() => search ? {folders: [], images: files} : contents(files, folder),
    [files, search, folder]);
  const visible = images.slice(0, shown);
  const partial = loading && !search ? "+" : "";
  let summary = "Loading files…";
  if (total !== undefined) {
    if (search) summary = plural(total, "match", "matches");
    else if (loading || error) summary = "Indexed " + count(files.length) + " of " + plural(total, "PNG");
    else summary = plural(images.length, "PNG") + " in this folder, " + count(total) + " in this source";
  }
  return <section className="al-files" aria-label="Files" ref={listRef} tabIndex={-1}>
    {!search && <FolderPath folder={folder} onOpen={onFolder}/>}
    <p className="al-summary" role="status">{summary}</p>
    {error && <Alert type="error" showIcon message="Couldn't load the file list" description={error}
      action={<Button size="small" onClick={retry}>Try again</Button>}/>}
    {total === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={search ? "No paths contain “" + search + "”." : "This source has no PNGs."}/>}
    {total === undefined && loading && <Spin/>}
    <ul>
      {folders.map(([name, size]) => <li key={name + "/"}>
        <button type="button" className="al-row al-folder" onClick={() => onFolder(folder + name + "/")}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 3h5l1.5 2H15v8H1z"/></svg>
          <span className="al-name">{name}</span>
          <span className="al-meta">{count(size)}{partial}</span>
        </button>
      </li>)}
      {visible.map(file => <ImageRow key={file.path} file={file} label={search ? file.path : file.path.slice(folder.length)}
        selected={selected === file.path} onSelect={() => onSelect(file)}/>)}
    </ul>
    {(search ? total : images.length) > shown && <Button block onClick={onMore}>Show more</Button>}
  </section>;
}

function SourceBrowser({client, sources, revision, source, onSource}) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState("");
  const [shown, setShown] = useState(pageSize);
  const [read, open, display] = useRead(client);
  const list = useRef(null), viewer = useRef(null);
  // Keep the folder index while a search is open.
  const index = useArtwork(client, source.id, "", shown, revision);
  const found = useArtwork(client, search && source.id, search, shown, revision);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(input.trim());
      setShown(pageSize);
    }, input.trim() ? 250 : 0);
    return () => clearTimeout(timer);
  }, [input]);

  function changeFolder(next) {
    setFolder(next);
    setShown(pageSize);
    list.current.scrollTop = 0;
    list.current.focus({preventScroll: true});
  }
  function select(file) {
    setFolder(file.path.slice(0, file.path.lastIndexOf("/") + 1));
    open(source, file);
    // Stacked layouts put the viewer below the list.
    requestAnimationFrame(() => {
      if (viewer.current?.getBoundingClientRect().top > list.current?.getBoundingClientRect().bottom) {
        viewer.current.scrollIntoView();
      }
    });
  }

  const names = Object.entries(kinds).map(([kind, label]) => ({label,
    options: [...new Map(sources.filter(row => row.kind === kind).map(row => [group(row), row.name]))]
      .map(([value, name]) => ({value, label: name}))})).filter(({options}) => options.length);
  const versions = sources.filter(row => group(row) === group(source));
  const repeated = version => versions.filter(row => row.version === version).length > 1;
  return <>
    <div className="al-controls">
      <label><span>Source</span>
        <Select aria-label="Source" showSearch optionFilterProp="label" options={names} value={group(source)}
          onChange={value => onSource(sources.find(row => group(row) === value).id)}/></label>
      <label><span>Version</span>
        <Select aria-label="Version" value={source.id} onChange={onSource} options={versions.map(({id, version}) =>
          ({value: id, label: repeated(version) ? version + " (" + id.slice(0, 8) + ")" : version}))}/></label>
      <label className="al-search"><span>Search {plural(source.count, "PNG")} by path</span>
        <Input aria-label="Search by path" type="search" allowClear maxLength={256} value={input}
          placeholder="graphics/icons" onChange={event => setInput(event.target.value)}/></label>
    </div>
    <div className="al-columns">
      <Files artwork={search ? found : index} search={search} folder={folder} onFolder={changeFolder} shown={shown}
        onMore={() => setShown(value => value + pageSize)} selected={read?.file.path} onSelect={select} listRef={list}/>
      <div className="al-detail" ref={viewer}>
        {read ? <ArtworkViewer read={read} source={source} onFetch={() => open(source, read.file)}
          onDisplay={size => display(read.serial, size)} onBack={() => list.current.scrollIntoView()}/>
          : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="Choose a file to read its original from the service."/>}
      </div>
    </div>
  </>;
}

export function ArtworkBrowser({client, statusClient, artworkEvents, statusEvents, access}) {
  const {token} = theme.useToken();
  const changes = useArtworkChanges(artworkEvents, access.canBrowse);
  const {sources, revision, loading, error} = useSources(client, changes && access.canBrowse + "/" + changes.files);
  const [chosen, setChosen] = useState();
  const [view, setView] = useState("items");
  const status = useStatus(statusEvents);
  const browser = useRef(null);
  // The default pack, until somebody opens another export.
  const [chosenPair, setPair] = useState();
  // The default is read as it is published. Until its new export is ready, its saved one is opened like any other pair.
  const {selected: main, exports = []} = status.shown ?? {};
  const isMain = ({version, packId}) => version === main?.runtimeVersion && packId === main?.packId;
  const published = (exports.find(isMain)?.state ?? "ready") === "ready";
  const pair = chosenPair && !(published && isMain(chosenPair)) ? chosenPair : undefined;
  // Only the default pack's changes are announced as items. Another pair changes with its own export.
  const exported = pair && exports.find(({version, packId}) => version === pair.version && packId === pair.packId)?.exportedAt;
  const turn = changes && [access.canBrowse, changes.items, exported].join("/");
  const pairKey = pair ? pair.version + "/" + pair.packId : "";
  const items = useMemo(() => pair ? {...client, listItems: query => client.listItems({...query, pair})} : client, [client, pairKey]);
  // Until something exists to browse, setup has the page to itself.
  const browsable = !statusClient || pair || main?.revision || sources?.length > 0;
  // Start with the files when there is no pack to show. Afterwards only the viewer switches.
  const settled = useRef(false);
  const start = useCallback(state => {
    if (!settled.current && ["no_pack", "unconfigured"].includes(state)) setView("files");
    settled.current = true;
  }, []);
  function choose(next) {
    settled.current = true;
    setView(next);
  }
  const source = sources?.find(({id}) => id === chosen) ?? sources?.[0];
  const colors = {
    "--al-border": token.colorBorderSecondary, "--al-text": token.colorText, "--al-muted": token.colorTextSecondary,
    "--al-hover": token.colorFillTertiary, "--al-selected": token.controlItemBgActive, "--al-accent": token.colorPrimary,
    "--al-surface": token.colorFillQuaternary, "--al-passed": token.colorSuccess, "--al-failed": token.colorError,
    "--al-untested": token.colorWarning,
  };
  const files = <>
    {error && <Alert type="error" showIcon message="Couldn't load sources" description={<>
      Reason: {error}{sources && <><br/>The files below were loaded earlier.</>}</>}/>}
    {!sources && loading && <Spin/>}
    {sources?.length === 0 && <Empty description={<>No artwork has been imported yet.<br/>
      It appears here once the library has the game files and a mod pack.</>}/>}
    {source && <SourceBrowser key={source.id} client={client} sources={sources} revision={revision}
      source={source} onSource={setChosen}/>}
  </>;
  return <PageLayout nav={[{name: "Asset Library"}]}>
    <style>{css}</style>
    <div className="al-page" style={colors}>
      <PageHeader title="Asset Library"/>
      {statusClient && <Overview state={status} client={statusClient} access={access}
        onView={next => { setPair({version: next.version, packId: next.packId}); choose("items"); requestAnimationFrame(() => browser.current?.scrollIntoView({block: "start"})); }}/>}
      {browsable && <div ref={browser} className={statusClient ? "al-browser al-panel" : "al-browser"}><Tabs activeKey={view} onChange={choose} items={[
        {key: "items", label: "Items", children: turn === undefined ? <Spin/> : <Items key={pairKey} client={items} turn={turn} colors={colors} onFirst={start}/>},
        {key: "files", label: "Files", children: files},
      ]}/></div>}
    </div>
  </PageLayout>;
}
