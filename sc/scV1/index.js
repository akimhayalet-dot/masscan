"use strict";

const fs = require("fs");
const mc = require("minecraftstatuspinger");

const INPUT_FILE = "result.txt";
const OUTPUT_FILE = "finish.txt";

const CONCURRENCY = 50;
const TIMEOUT = 5000;


// ===============================
// Читаем result.txt
// ===============================

if (!fs.existsSync(INPUT_FILE)) {
    console.error('Ошибка: файл "result.txt" не найден.');
    process.exit(1);
}

const text = fs.readFileSync(INPUT_FILE, "utf8");


// ===============================
// Парсим IP и порт
// ===============================

// Формат:
// open tcp 55046 45.86.81.37 1786120052

const regex = /open\s+tcp\s+(\d{1,5})\s+((?:\d{1,3}\.){3}\d{1,3})/gi;

const servers = [];
const seen = new Set();

let match;

while ((match = regex.exec(text)) !== null) {
    const port = Number(match[1]);
    const ip = match[2];

    if (port < 1 || port > 65535) {
        continue;
    }

    const ipParts = ip.split(".").map(Number);

    if (
        ipParts.length !== 4 ||
        ipParts.some(part => part < 0 || part > 255)
    ) {
        continue;
    }

    const key = `${ip}:${port}`;

    if (!seen.has(key)) {
        seen.add(key);

        servers.push({
            ip: ip,
            port: port
        });
    }
}

console.log(`Найдено серверов: ${servers.length}`);

if (servers.length === 0) {
    console.log("В result.txt не найдено IP:PORT.");
    process.exit(0);
}


// ===============================
// Очистка текста
// ===============================

function cleanText(value) {
    if (value === null || value === undefined) {
        return "";
    }

    return String(value)
        .replace(/§[0-9a-fk-or]/gi, "")
        .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
        .replace(/\r?\n/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}


// ===============================
// Получение MOTD
// ===============================

function getMotd(status) {
    if (!status) {
        return "";
    }

    if (typeof status.motd === "string") {
        return cleanText(status.motd);
    }

    if (status.motd && typeof status.motd === "object") {
        return cleanText(
            status.motd.clean ||
            status.motd.raw ||
            status.motd.text ||
            status.motd.html ||
            ""
        );
    }

    return "";
}


// ===============================
// Получение версии
// ===============================

function getVersion(status) {
    if (!status || !status.version) {
        return "Unknown";
    }

    if (typeof status.version === "string") {
        return cleanText(status.version);
    }

    if (typeof status.version === "object") {
        return cleanText(
            status.version.name ||
            status.version.name_clean ||
            status.version.protocol ||
            "Unknown"
        );
    }

    return "Unknown";
}


// ===============================
// Проверяем сервер
// ===============================

async function checkServer(server) {
    const start = Date.now();

    try {
        const result = await mc.lookup({
            host: server.ip,
            port: server.port,
            ping: true,
            timeout: TIMEOUT,
            SRVLookup: false,
            JSONParse: true
        });

        const elapsed = Date.now() - start;

        if (!result || !result.status) {
            return {
                online: false,
                ip: server.ip,
                port: server.port,
                error: "Нет ответа"
            };
        }

        const status = result.status;

        // MOTD
        let description = getMotd(status);

        if (!description && status.description) {
            if (typeof status.description === "string") {
                description = cleanText(status.description);
            } else if (typeof status.description === "object") {
                description = cleanText(
                    status.description.text ||
                    status.description.clean ||
                    status.description.raw ||
                    ""
                );
            }
        }

        // Версия
        const version = getVersion(status);

        // Игроки
        let playersOnline = 0;
        let playersMax = 0;

        if (status.players) {
            playersOnline =
                Number(status.players.online) || 0;

            playersMax =
                Number(status.players.max) || 0;
        }

        // Название = MOTD
        const name = description || "Unknown";

        // Ping
        const ping =
            Number(result.latency) || elapsed;

        return {
            online: true,
            ip: server.ip,
            port: server.port,
            name: name,
            players: playersOnline,
            maxPlayers: playersMax,
            version: version,
            description: description,
            ping: ping
        };

    } catch (error) {
        return {
            online: false,
            ip: server.ip,
            port: server.port,
            error: error && error.message
                ? error.message
                : "Timeout / connection error"
        };
    }
}


// ===============================
// Безопасный текст для файла
// ===============================

function escapeText(value) {
    return String(value || "")
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\r?\n/g, " ");
}


// ===============================
// Основная функция
// ===============================

async function run() {

    // Очищаем старый finish.txt
    fs.writeFileSync(OUTPUT_FILE, "", "utf8");

    let nextIndex = 0;
    let completed = 0;
    let online = 0;
    let offline = 0;


    // ===============================
    // Worker
    // ===============================

    async function worker() {

        while (true) {

            const index = nextIndex++;

            if (index >= servers.length) {
                return;
            }

            const server = servers[index];

            const result = await checkServer(server);

            completed++;


            // ===============================
            // ONLINE
            // ===============================

            if (result.online) {

                online++;

                const line =
                    `[ONLINE] ` +
                    `${result.ip}:${result.port} | ` +
                    `"${escapeText(result.name)}" | ` +
                    `${result.players}/${result.maxPlayers} | ` +
                    `"${escapeText(result.version)}" | ` +
                    `"${escapeText(result.description)}" | ` +
                    `${result.ping}ms`;

                console.log(
                    `[${completed}/${servers.length}] ${line}`
                );

                fs.appendFileSync(
                    OUTPUT_FILE,
                    line + "\n",
                    "utf8"
                );
            }


            // ===============================
            // OFFLINE
            // ===============================

            else {

                offline++;

                console.log(
                    `[${completed}/${servers.length}] ` +
                    `[OFFLINE] ` +
                    `${result.ip}:${result.port} | ` +
                    `${result.error}`
                );
            }
        }
    }


    // ===============================
    // Запускаем workers
    // ===============================

    const workers = [];

    const workerCount = Math.min(
        CONCURRENCY,
        servers.length
    );

    for (let i = 0; i < workerCount; i++) {
        workers.push(worker());
    }

    await Promise.all(workers);


    // ===============================
    // Итог
    // ===============================

    console.log("");
    console.log("========================================");
    console.log("ПРОВЕРКА ЗАВЕРШЕНА");
    console.log("========================================");
    console.log(`Всего:       ${servers.length}`);
    console.log(`Онлайн:      ${online}`);
    console.log(`Не ответили: ${offline}`);
    console.log(`Результат:   ${OUTPUT_FILE}`);
    console.log("========================================");
}


// ===============================
// Запуск
// ===============================

run().catch(error => {
    console.error("");
    console.error("Критическая ошибка:");
    console.error(error);
    process.exit(1);
});