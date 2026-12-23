import {registerHooks} from "node:module";

// Run the entire standalone suite with Clusterio imports unavailable, even
// when the development workspace has installed the optional integration.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@clusterio/")) throw new Error("Unexpected standalone dependency " + specifier);
    return next(specifier, context);
  },
});
