# Web Resource Manager

MPL-2.0 browser-native ES module. No runtime dependencies.

`new ResourceManager({manifestUrl, getPolicy, storageName, supported})` provides `load`, `download`, `resume`, `pause`, `update`, `remove`, `list`, `status`, and `checkForUpdates`. Policy defaults all three settings to true; manual transfers bypass policy. Events: progress, state, installed, error.

Manifest: schemaVersion 1, resources array; descriptors require id, version, formatVersion, url, size (compressed bytes), sha256, format (json/text/binary), compression (none/gzip). Use immutable HTTPS URLs. Resume requires Range/If-Range and ETag or Last-Modified. One manager per storage namespace; host owns cross-context coordination and policy persistence. Hashing currently buffers compressed bytes in memory. Run npm test.
