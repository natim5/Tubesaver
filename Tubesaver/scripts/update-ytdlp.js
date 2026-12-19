#!/usr/bin/env node
"use strict";

// Build-time helper.
//
// youtube-dl-exec downloads yt-dlp only when it is installed, so a
// cached node_modules directory (or an old lockfile) can leave the
// deployed app with a yt-dlp that YouTube no longer accepts. Replace
// the bundled binary with the latest upstream release on every
// install/build. Failures are non-fatal: the app still has the
// binary that youtube-dl-exec installed and refreshes it at runtime.

const fs = require("fs");
const path = require("path");
const https = require("https");
const { spawnSync } = require("child_process");

function resolveBinaryPath() {
    try {
        const constants =
            require("youtube-dl-exec").constants;

        if (constants && constants.YOUTUBE_DL_PATH) {
            return constants.YOUTUBE_DL_PATH;
        }
    } catch (error) {
        // Fall through to the default location.
    }

    return path.join(
        __dirname,
        "..",
        "node_modules",
        "youtube-dl-exec",
        "bin",
        process.platform === "win32"
            ? "yt-dlp.exe"
            : "yt-dlp"
    );
}

const destination = resolveBinaryPath();

const assetName =
    process.platform === "win32"
        ? "yt-dlp.exe"
        : "yt-dlp";

const downloadUrl =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/" +
    assetName;

function download(url, filePath, redirectsLeft) {
    return new Promise((resolve, reject) => {
        const request = https.get(
            url,
            {
                headers: {
                    "User-Agent": "TubeSaver-build"
                },
                timeout: 45000
            },
            response => {
                const status = response.statusCode || 0;

                if (
                    status >= 300 &&
                    status < 400 &&
                    response.headers.location &&
                    redirectsLeft > 0
                ) {
                    response.resume();

                    const nextUrl = new URL(
                        response.headers.location,
                        url
                    ).toString();

                    download(
                        nextUrl,
                        filePath,
                        redirectsLeft - 1
                    ).then(resolve, reject);

                    return;
                }

                if (status !== 200) {
                    response.resume();
                    reject(
                        new Error(
                            `Unexpected HTTP ${status} downloading ${url}`
                        )
                    );
                    return;
                }

                const output =
                    fs.createWriteStream(filePath);

                response.pipe(output);

                output.on("finish", () => {
                    output.close(resolve);
                });

                output.on("error", reject);
                response.on("error", reject);
            }
        );

        request.on("timeout", () => {
            request.destroy(
                new Error("Timed out downloading yt-dlp.")
            );
        });

        request.on("error", reject);
    });
}

async function main() {
    const tempPath =
        `${destination}.tmp-${process.pid}`;

    try {
        await fs.promises.mkdir(
            path.dirname(destination),
            { recursive: true }
        );

        await download(downloadUrl, tempPath, 5);

        const stats =
            await fs.promises.stat(tempPath);

        if (stats.size < 50000) {
            throw new Error(
                "Downloaded yt-dlp file is unexpectedly small."
            );
        }

        await fs.promises.chmod(tempPath, 0o755);

        const probe = spawnSync(
            tempPath,
            ["--version"],
            {
                encoding: "utf8",
                timeout: 15000
            }
        );

        const version =
            String(probe.stdout || "").trim();

        if (
            probe.status !== 0 ||
            !/^\d{4}\.\d{2}\.\d{2}/.test(version)
        ) {
            throw new Error(
                "Downloaded yt-dlp binary could not be executed" +
                (process.platform === "win32"
                    ? "."
                    : " (is Python 3 installed?).")
            );
        }

        await fs.promises.rename(
            tempPath,
            destination
        );

        console.log(
            `yt-dlp ${version} installed to ${destination}`
        );
    } catch (error) {
        await fs.promises
            .rm(tempPath, { force: true })
            .catch(() => {});

        console.warn(
            "Could not update bundled yt-dlp during install:",
            error.message
        );
    }
}

main();
