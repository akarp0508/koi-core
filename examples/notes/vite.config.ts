import { koiVite } from "koi-core/vite";

// This example uses the repo's own koi-core through a link (`file:../..`), whose files live
// outside this folder, so the dev server must be allowed to serve them.
export default koiVite({ server: { fs: { allow: ["../.."] } } });
