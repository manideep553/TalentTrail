// Integration tests must never open the developer's catalog or run its paid scheduler.
process.env.JOB_SEARCH_MODE = "live";
process.env.JOB_CATALOG_SYNC_ENABLED = "0";
