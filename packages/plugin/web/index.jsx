import {useAccount} from "@clusterio/web_ui";
import {LibraryStatusRequest} from "../index.js";
import {artworkClient} from "./artwork.js";
import {ArtworkBrowser} from "./artwork-browser.jsx";
import {libraryStatusClient} from "./status.js";

// Viewers who can only browse never ask for the status.
function Page({client, statusClient}) {
  const allowed = useAccount().hasPermission(LibraryStatusRequest.permission);
  return <ArtworkBrowser client={client} statusClient={allowed ? statusClient : undefined}/>;
}

export default async function setup({control, plugin}) {
  const client = artworkClient(control), statusClient = libraryStatusClient(control);
  control.hooks.pages.attach(plugin.name, () => [{
    path: "/asset-library", sidebarName: "Asset Library", permission: "graphics.browse",
    content: <Page client={client} statusClient={statusClient}/>,
  }]);
}
