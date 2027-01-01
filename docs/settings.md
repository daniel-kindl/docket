# Settings

| Setting                    | Default                  | What                                                                                                          |
| -------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `DOCKET_DATA`              | `.data`                  | Folder for the database (`docket.db`), the images of tasks (`files`) and the files of the Dump (`idea-files`) |
| `DOCKET_LISTEN`            | `127.0.0.1:8420`         | Address and port                                                                                              |
| `DOCKET_ORIGINS`           | `http://localhost:8420`  | Each address under which you open Docket, with commas between them. Docket refuses all others                 |
| `DOCKET_LOGIN`             | `on`                     | `off` opens the pages [without a password](install.md#without-a-login)                                        |
| `DOCKET_GITHUB_TOKEN_FILE` | none                     | File with a GitHub token that can read your pull requests                                                     |
| `DOCKET_GITHUB_API`        | `https://api.github.com` | Address of the GitHub API                                                                                     |
| `DOCKET_UPDATE_CHECK`      | `on`                     | `off` stops the daily [check for a new version](#what-docket-connects-to)                                     |
| `DOCKET_UPDATE_DIR`        | none                     | Folder that Docket shares with the helper that [updates it with a button](install.md#update-with-a-button)    |
| `DOCKET_TIME_ZONE`         | the one of the system    | Time zone of all days and times, such as `Europe/Prague`                                                      |
| `DOCKET_BACKUP`            | none                     | Folder for the daily copy. It must exist                                                                      |
| `DOCKET_BACKUP_TIME`       | `03:00`                  | Time of the daily copy                                                                                        |

The image sets `DOCKET_DATA` to `/data` and `DOCKET_LISTEN` to `0.0.0.0:8420`. Its time zone is UTC until you set one. Put the file for GitHub into `secrets`, with read access for `user` only.

## Connect GitHub

An agent can link the pull requests of its task. Docket reads each one once a minute and shows its state and its checks. A finished task waits for the merge of its pull requests. When you merged each one, with any commit, the task is Completed. Docket never writes to GitHub.

1. On GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens** and create a token for the repositories that you use, with read-only access to **Actions**, **Commit statuses** and **Pull requests**.
2. Save it in a file that only you can read, and start Docket with `DOCKET_GITHUB_TOKEN_FILE`.

Docket reads this file for each query, so you can replace the token without a restart. Without a token, all else works, and an agent finishes a task without a pull request.

## What Docket connects to

Docket makes outgoing connections to GitHub and to the pages that you link in the Dump. It reads each linked page once, to show its title.

At the start and once a day, Docket asks GitHub for its latest release, and Settings shows a newer one. The request has no token and nothing about you, but GitHub sees the public address of your server. `DOCKET_UPDATE_CHECK=off` stops it. The check uses `DOCKET_GITHUB_API`, so turn it off when that is another server than the one of GitHub.

The reading of a page is limited, because the address can lead anywhere. Docket connects only to public addresses, over `http` or `https` on the standard ports, follows at most 3 redirects and stops after 5 seconds or 1 MB. It sends no cookies and nothing about you, and it uses no proxy. So a link to a computer in your home or Tailscale network gets no title. A device that has a public IPv6 address counts as public. The site of the page sees the public address of your server.
