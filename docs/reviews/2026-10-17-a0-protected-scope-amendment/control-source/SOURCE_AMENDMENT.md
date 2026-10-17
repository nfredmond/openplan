# Primary traceback timing amendment before first handoff

Static inspection found one diagnostic-ordering issue in the unexecuted control draft. It held the actual exception/traceback object, restored the scratch source bytes, then formatted the traceback. Python can retrieve source text while formatting. The resulting text could display restored source lines for a mutated frame. This is a source inference, not an observed runtime failure.

The replacement captures primary traceback text in the except block, before selector/FD cleanup or overlay restoration. A formatting error is recorded separately and prevents acceptance. The original exception and traceback object still control propagation. No subject code, assertion, fixture, mutation anchor, expected label, reader, path mapping, selection or count changes.

All14 own control draft files, including the first draft pins/handoff, remain byte-exact in private control-source-preparation/control-source-draft01. SNAPSHOT.json records original and snapshot descriptors. The copied files are new owned control source and metadata, not the retained1513-input corpus. Existing private draft handoff/readback files remain unchanged. The original nine-file subject handoff and frozen22 descriptors remain unchanged.

CONTROL_SOURCE_PINS_02.json and CONTROL_SOURCE_HANDOFF_02.json supersede the initial control draft seal. Initial public pins/handoff remain historical draft records; their referenced source bytes are in the snapshot. No control has run, and no syntax, import, traceback, FD or cleanup behavior is established. ROOT must read this amendment and exact source before any runner preparation.
