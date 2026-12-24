import {useAccount} from "@clusterio/web_ui";
import {ClientDownloadRequest, LibraryStatusRequest} from "../index.js";
import {artworkClient} from "./artwork.js";
import {ArtworkBrowser} from "./artwork-browser.jsx";
import {libraryStatusClient} from "./status.js";

const listings = ["core.instance.list", "core.instance.subscribe", "core.mod_pack.list", "core.mod_pack.subscribe"];

// Viewers who can only browse never ask for the status.
function Page({client, statusClient}) {
  const account = useAccount();
  const canList = listings.every(permission => account.hasPermission(permission));
  return <ArtworkBrowser client={client} access={{canList, canManage: account.hasPermission(ClientDownloadRequest.permission),
    canConfigure: account.hasPermission("core.controller.update_config"),
    canSelect: canList && account.hasPermission("core.controller.update_config")}}
    statusClient={account.hasPermission(LibraryStatusRequest.permission) ? statusClient : undefined}/>;
}

export default async function setup({control, plugin}) {
  const client = artworkClient(control), statusClient = libraryStatusClient(control);
  control.hooks.pages.attach(plugin.name, () => [{
    path: "/asset-library", sidebarName: "Asset Library", permission: "asset_library.browse",
    content: <Page client={client} statusClient={statusClient}/>,
  }]);
}
