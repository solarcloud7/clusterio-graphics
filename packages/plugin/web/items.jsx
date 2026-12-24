import {useCallback, useEffect, useRef, useState} from "react";
import {Alert, Button, Empty, Input, Modal, Select, Spin, Typography} from "antd";
import {count, plural} from "./format.js";
import {useUpdates} from "./updates.js";

const {Text} = Typography;
const pageSize = 120, recheckMs = 3_000;
// One item's category and the filter for all of them.
const categoryNames = {
  item: ["Item", "Items"], fluid: ["Fluid", "Fluids"], recipe: ["Recipe", "Recipes"],
  "virtual-signal": ["Signal", "Signals"], entity: ["Entity", "Entities"], quality: ["Quality", "Qualities"],
  "asteroid-chunk": ["Asteroid chunk", "Asteroid chunks"], technology: ["Technology", "Technologies"],
  achievement: ["Achievement", "Achievements"], "space-location": ["Space location", "Space locations"],
};
const id = ({type, name}) => type + "/" + name;

// Load the pages somebody asks to see. Every page after the first belongs to the
// same pack as the first one, or the controller answers that the pack changed.
function useItems(client, {search, category, shown, turn}) {
  const key = JSON.stringify([search, category, turn]);
  const [state, setState] = useState({});
  const current = state.key === key ? state : {key, items: []};
  const {items, total, error} = current;
  const loading = !error && (total === undefined || items.length < Math.min(total, shown));
  useEffect(() => {
    if (!loading) return undefined;
    let live = true;
    const offset = items.length;
    client.listItems({search, category, offset, limit: pageSize, snapshot: offset ? current.snapshot : undefined}).then(reply => {
      if (!live) return;
      if (!reply.items.length && offset < reply.total) throw new Error("The list of items ended early.");
      setState({key, ...reply, items: [...items, ...reply.items]});
    }).catch(failure => live && setState({key, items: [], error: failure}));
    return () => { live = false; };
  }, [client, key, loading, items.length]);
  // While the next answer is on its way, the last problem still counts, and the filter keeps its choices.
  const preparing = loading && state.error?.state !== "changed" ? state.error : undefined;
  return {...current, loading, error: error ?? preparing, categories: state.categories ?? []};
}

function Picture({picture}) {
  if (!picture) return null;
  if (picture.png) return <img src={"data:image/png;base64," + picture.png} alt="" draggable={false}/>;
  return <span className="al-meta">{picture.state === "missing" ? "No picture" : "Couldn't load"}</span>;
}

function Tile({item, snapshot, pictures, onOpen, onError}) {
  const tile = useRef(null);
  const [near, setNear] = useState(false);
  const [picture, setPicture] = useState(item.available ? undefined : {state: "missing"});
  useEffect(() => {
    const observer = new IntersectionObserver(entries => setNear(entries.at(-1).isIntersecting), {rootMargin: "200px"});
    observer.observe(tile.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!near || picture) return undefined;
    return pictures(snapshot, item, ({picture: next, error}) => {
      setPicture(next ?? {state: "failed"});
      if (error) onError(error);
    });
  }, [near, picture, pictures, snapshot, item, onError]);
  return <li><button type="button" className="al-tile" ref={tile} onClick={() => onOpen(item)} aria-haspopup="dialog" title={item.name}>
    <span className="al-picture"><Picture picture={picture}/></span>
    <span className="al-name">{item.name}</span>
    <span className="al-meta">{categoryNames[item.category][0]}</span>
  </button></li>;
}

// Read the picture again when an item is opened, so an old pack's picture is never shown as the current one.
function ItemDetails({item, snapshot, pack, pictures, onError}) {
  const [{picture, error}, setReply] = useState({});
  useEffect(() => pictures(snapshot, item, reply => {
    if (reply.error?.state === "changed") onError(reply.error);
    else setReply(reply);
  }, {fresh: true}), [pictures, snapshot, item, onError]);
  let content = <Spin/>;
  if (error) content = <Alert type="error" showIcon message="Couldn't load the picture" description={error.message}/>;
  else if (picture?.png) {
    content = <img className="al-fit al-small" src={"data:image/png;base64," + picture.png} alt={item.name + " icon"}/>;
  } else if (picture) {
    content = <Alert type="warning" showIcon message={picture.state === "missing" ? "This pack has no picture for this item."
      : "The library couldn't read this picture."}/>;
  }
  return <>
    <div className="al-stage">{content}</div>
    <dl className="al-facts">
      <div><dt>Name</dt><dd><Text copyable data-fact="name">{item.name}</Text></dd></div>
      <div><dt>Category</dt><dd data-fact="category">{categoryNames[item.category][0]}</dd></div>
      <div><dt>Size</dt><dd data-fact="icon-size">
        {picture?.png ? count(picture.width) + " × " + count(picture.height) + " px" : picture || error ? "Unknown" : "…"}</dd></div>
      <div><dt>Pack</dt><dd data-fact="pack">{pack.name}</dd></div>
      <div><dt>Pack revision</dt><dd><Text copyable code data-fact="revision">{pack.revision}</Text></dd></div>
    </dl>
  </>;
}

function Problem({error, onRetry}) {
  if (error.state === "no_pack") {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<>{error.message}<br/>Items appear here once a pack is set.</>}/>;
  }
  if (error.state === "resolving") return <Alert type="info" showIcon icon={<Spin size="small"/>} message={error.message}/>;
  if (error.state === "unconfigured") {
    return <Alert type="warning" showIcon message="The controller isn't connected to an Asset Library yet."/>;
  }
  const denied = error.message === "Permission denied";
  return <Alert type="error" showIcon message={denied ? "You don't have permission to see these items" : "Couldn't load items"}
    description={denied ? "Ask an administrator for permission to browse artwork." : error.message}
    action={<Button size="small" onClick={onRetry}>Try again</Button>}/>;
}

export function Items({client, colors, onFirst}) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [shown, setShown] = useState(pageSize);
  const [reloads, setReloads] = useState(0);
  const [changed, setChanged] = useState(false);
  const [failure, setFailure] = useState();
  const [selected, setSelected] = useState();
  const [open, setOpen] = useState(false);
  const list = useItems(client, {search, category, shown, turn: reloads});
  const {items, total, error, loading, snapshot, pack, categories} = list;
  const known = useRef();
  const {pictures} = client;

  function close() {
    setOpen(false);
    setSelected(undefined);
  }
  const show = useCallback(item => {
    setSelected(item);
    setOpen(true);
  }, []);
  const reload = useCallback(() => {
    setShown(pageSize);
    setReloads(value => value + 1);
  }, []);
  const failed = useCallback(problem => {
    if (problem.state === "changed") reload();
    else setFailure(problem);
  }, [reload]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(input.trim());
      setShown(pageSize);
    }, input.trim() ? 250 : 0);
    return () => clearTimeout(timer);
  }, [input]);
  // A failed picture belongs to the list it was in.
  useEffect(() => setFailure(undefined), [search, category, reloads]);
  useEffect(() => { if (error || total !== undefined) onFirst(error?.state); }, [error, total, onFirst]);
  useEffect(() => {
    if (error?.state === "changed") return reload();
    if (error?.state !== "resolving") return undefined;
    const timer = setInterval(() => { if (!document.hidden) reload(); }, recheckMs);
    return () => clearInterval(timer);
  }, [error, reload]);
  useEffect(() => {
    if (!snapshot || snapshot === known.current) return;
    // Say so when the pack was replaced while somebody was looking at it.
    if (known.current) setChanged(true);
    known.current = snapshot;
    close();
    if (category && !categories.some(({name}) => name === category)) setCategory("");
  }, [snapshot]);

  const problem = error?.state === "changed" ? undefined : error;
  // Notice a new pack, or that a problem is over. An outage keeps what is already here.
  useUpdates(async () => {
    if (error) return reload();
    if (!snapshot) return undefined;
    return client.listItems({search: "", category: "", offset: 0, limit: 1, snapshot}).then(() => {}, failure => {
      if (failure.state === "changed" || failure.message === "Permission denied") reload();
    });
  });
  useEffect(() => { if (problem) close(); }, [problem]);
  const label = category && categoryNames[category][1];
  let summary = "Loading items…";
  if (problem) summary = "";
  else if (total !== undefined) {
    summary = search ? plural(total, "match", "matches") + " in " + pack.name
      : (label ? label + ": " : "") + count(total) + " in " + pack.name;
  }
  return <section className="al-items" aria-label="Items">
    <div className="al-controls al-item-controls">
      <label><span>Search by name</span>
        <Input aria-label="Search by name" type="search" allowClear maxLength={256} value={input}
          placeholder="iron plate" onChange={event => setInput(event.target.value)}/></label>
      <label><span>Category</span>
        <Select aria-label="Category" value={category} onChange={value => { setCategory(value); setShown(pageSize); }}
          options={[{value: "", label: "All"}, ...categories.map(({name, count: size}) =>
            ({value: name, label: categoryNames[name][1] + " (" + count(size) + ")"}))]}/></label>
    </div>
    {changed && !problem && <Alert type="info" showIcon closable onClose={() => setChanged(false)}
      message="The pack changed, so its items were loaded again."/>}
    {failure && <Alert type="error" showIcon message="Some pictures couldn't be loaded" description={failure.message}
      action={<Button size="small" onClick={reload}>Try again</Button>}/>}
    <p className="al-summary" role="status">{summary}</p>
    {problem && <Problem error={problem} onRetry={reload}/>}
    {total === undefined && !problem && <Spin/>}
    {total === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={search ? "No " + (label ? label.toLowerCase() : "items") + " match “" + search + "”." : "This pack has no items."}/>}
    <ul className="al-grid">{items.map(item => <Tile key={id(item)} item={item} snapshot={snapshot} pictures={pictures}
      onOpen={show} onError={failed}/>)}</ul>
    {total > shown && <Button block loading={loading} onClick={() => setShown(value => value + pageSize)}>Show more</Button>}
    <Modal className="al-page al-item" style={colors} open={open} title={selected?.name} footer={null}
      onCancel={() => setOpen(false)} destroyOnHidden>
      {selected && pack && <ItemDetails key={id(selected)} item={selected} snapshot={snapshot} pack={pack} pictures={pictures} onError={failed}/>}
    </Modal>
  </section>;
}
