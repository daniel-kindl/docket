# Copies and restore

Once a day, Docket writes a complete copy into the folder of `DOCKET_BACKUP`, while it runs. The first copy comes at the first start, and a missed one at the next start. The old copy stays until the new one is complete, so the disk needs room for two. **Settings > Connections** shows the time of the last copy, or that it failed. The log has the reason, such as `ENOSPC` for a full disk, and Docket tries again after an hour.

- There is one copy. For older ones and for the loss of the disk, let your own backup program save this folder. Set `DOCKET_BACKUP_TIME` to a time before it starts.
- A copy has all your texts, images and files, and the hashes of the password and the keys. Something that you delete stays in it until the next copy.
- The files in `secrets` and `compose.yaml` are not in it.

To restore a copy:

```sh
docker compose stop
mv data data-old
cp -a backup/docket-<time> data
docker compose up -d
```

Log in with the password of the time of the copy, and look for a task that you know. Then delete `data-old`.

To test a copy without a change to the running Docket, start a second one with it, and open <http://localhost:8421>. `<version>` is the version that you use, such as `0.1.0`:

```sh
cp -a backup/docket-<time> test-data
docker run --rm -p 127.0.0.1:8421:8420 --user "$(id -u):$(id -g)" -v ./test-data:/data -e DOCKET_ORIGINS=http://localhost:8421 ghcr.io/daniel-kindl/docket:<version>
```
