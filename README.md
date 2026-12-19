# Web Resource Manager

MPL-2.0 browser-native ES module. No runtime dependencies.

`new ResourceManager({manifestUrl, getPolicy, storageName, supported})` provides `load`, `download`, `resume`, `pause`, `update`, `remove`, `list`, `status`, and `checkForUpdates`. Policy defaults all three settings to true; manual transfers bypass policy. Events: progress, state, installed, error.

Manifest: schemaVersion 1, resources array; descriptors require id, version, formatVersion, url, size (compressed bytes), sha256, format (json/text/binary), compression (none/gzip). Use immutable HTTPS URLs. Resume requires Range/If-Range and ETag or Last-Modified. One manager per storage namespace; host owns cross-context coordination and policy persistence. Hashing currently buffers compressed bytes in memory. Run npm test.

### Per-call loading policy

`load(id, { allowDownload = true, allowUpdate = true } = {})` can restrict automatic transfers for a particular call. Both flags only restrict the configured policy; they cannot override a disabled policy or data-saving mode. With both false, loading uses installed data only, without accessing the network. If no compatible installed resource exists, the promise rejects with the existing deferred-download error. Manual download and update are unaffected.
