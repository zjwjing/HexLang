"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_path_1 = __importDefault(require("node:path"));
const node_test_1 = require("node:test");
const utils = __importStar(require("../src/utils"));
const nodeModule = require('node:module');
function loadWithVscodeMock(modulePath, mock) {
    const originalLoad = nodeModule._load;
    const sourceDir = node_path_1.default.resolve(__dirname, '../src');
    nodeModule._load = function (request, parent, isMain) {
        if (request === 'vscode')
            return mock;
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        for (const filename of Object.keys(require.cache)) {
            if (filename.startsWith(sourceDir + node_path_1.default.sep))
                delete require.cache[filename];
        }
        return require(modulePath);
    }
    finally {
        nodeModule._load = originalLoad;
    }
}
function deferred() {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
}
function createVscodeMock() {
    const commands = new Map();
    const panels = [];
    class MarkdownString {
        constructor() {
            this.value = '';
            this.isTrusted = false;
        }
        appendMarkdown(value) {
            this.value += value;
            return this;
        }
    }
    class Hover {
        constructor(contents) {
            this.contents = contents;
        }
    }
    const mock = {
        Uri: {
            joinPath(base, ...segments) {
                return { toString: () => `${String(base).replace(/\/$/, '')}/${segments.join('/')}` };
            },
        },
        workspace: {
            workspaceFolders: [{ uri: 'file:///workspace' }],
            fs: {
                readFile: async (_uri) => {
                    throw new Error('Unexpected readFile call');
                },
            },
            getConfiguration: () => ({ get: (_key, fallback) => fallback }),
        },
        commands: {
            registerCommand: (name, callback) => {
                commands.set(name, callback);
                return { dispose: () => undefined };
            },
        },
        languages: { registerHoverProvider: () => ({ dispose: () => undefined }) },
        window: {
            showWarningMessage: async () => undefined,
            showInformationMessage: async () => undefined,
            showErrorMessage: async () => undefined,
            showInputBox: async () => undefined,
            withProgress: async (_options, task) => task(),
            createWebviewPanel: () => {
                const panel = { webview: { html: '' } };
                panels.push(panel);
                return panel;
            },
        },
        ProgressLocation: { Notification: 15 },
        ViewColumn: { One: 1, Beside: 2 },
        MarkdownString,
        Hover,
    };
    return { mock, commands, panels };
}
const hoverLine = 'const answer = 42;';
const targetIndex = utils.djb2Hash(hoverLine) % 64;
function createHexData(targetName = '太极') {
    return {
        hexagrams: Array.from({ length: 64 }, (_, index) => ({
            bin: index.toString(2).padStart(6, '0'),
            name: index === targetIndex ? targetName : `卦${index}`,
            english: `English ${index}`,
            pinyin: `pinyin${index}`,
            tags: ['test'],
            weight: 0.5,
            yao_weights: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
        })),
        tagToOp: {},
    };
}
function encodeJson(value) {
    return new TextEncoder().encode(JSON.stringify(value));
}
function createContext() {
    return {
        extensionUri: 'file:///extension',
        subscriptions: [],
    };
}
function hoverRequest(provider) {
    return provider.provideHover({ lineAt: () => ({ text: hoverLine }) }, { line: 0, character: 0 }, { isCancellationRequested: false });
}
(0, node_test_1.test)('decodeJsonBytes decodes UTF-8 from a Uint8Array view', () => {
    const decode = utils.decodeJsonBytes;
    strict_1.default.equal(typeof decode, 'function');
    const bytes = encodeJson(createHexData());
    const padded = new Uint8Array(bytes.length + 2);
    padded.set(bytes, 1);
    strict_1.default.deepEqual(decode(padded.subarray(1, -1)), createHexData());
});
(0, node_test_1.test)('decodeJsonBytes rejects malformed JSON', () => {
    const decode = utils.decodeJsonBytes;
    strict_1.default.equal(typeof decode, 'function');
    strict_1.default.throws(() => decode(new TextEncoder().encode('{invalid')), SyntaxError);
});
(0, node_test_1.test)('setExtensionContext remains pending until provider data is loaded', async () => {
    const { mock } = createVscodeMock();
    const read = deferred();
    mock.workspace.fs.readFile = () => read.promise;
    const { HexProvider } = loadWithVscodeMock('../src/hexProvider', mock);
    const provider = new HexProvider();
    let completed = false;
    const initialization = Promise.resolve(provider.setExtensionContext(createContext()))
        .then(() => { completed = true; });
    await Promise.resolve();
    const completedBeforeLoad = completed;
    read.resolve(encodeJson(createHexData()));
    await initialization;
    strict_1.default.equal(completedBeforeLoad, false);
    strict_1.default.equal(provider.getStats().initialized, true);
    strict_1.default.equal(provider.getAllHexagrams().length, 64);
});
(0, node_test_1.test)('provideHover waits for asynchronous initialization', async () => {
    const { mock } = createVscodeMock();
    const read = deferred();
    mock.workspace.fs.readFile = () => read.promise;
    const { HexHoverProvider } = loadWithVscodeMock('../src/hover', mock);
    const provider = new HexHoverProvider();
    const pending = Symbol('pending');
    let result = pending;
    const hover = Promise.resolve(hoverRequest(provider));
    hover.then((value) => { result = value; });
    await Promise.resolve();
    await Promise.resolve();
    const resultBeforeLoad = result;
    read.resolve(encodeJson(createHexData()));
    const loadedResult = await hover;
    strict_1.default.equal(resultBeforeLoad, pending);
    strict_1.default.ok(loadedResult);
    strict_1.default.match(loadedResult.contents.value, /太极/);
});
(0, node_test_1.test)('provideHover decodes UTF-8 JSON bytes instead of comma-separated numbers', async () => {
    const { mock } = createVscodeMock();
    mock.workspace.fs.readFile = async () => encodeJson(createHexData());
    const { HexHoverProvider } = loadWithVscodeMock('../src/hover', mock);
    const result = await hoverRequest(new HexHoverProvider());
    strict_1.default.ok(result);
    strict_1.default.match(result.contents.value, /\[Hex64\] 太极/);
    strict_1.default.match(result.contents.value, /English/);
});
(0, node_test_1.test)('hover initialization falls back after malformed JSON', async () => {
    const { mock } = createVscodeMock();
    let reads = 0;
    mock.workspace.fs.readFile = async () => {
        reads += 1;
        return reads === 1
            ? new TextEncoder().encode('{invalid')
            : encodeJson(createHexData());
    };
    const { HexHoverProvider } = loadWithVscodeMock('../src/hover', mock);
    const result = await hoverRequest(new HexHoverProvider());
    strict_1.default.equal(reads, 2);
    strict_1.default.ok(result);
    strict_1.default.match(result.contents.value, /太极/);
});
(0, node_test_1.test)('activate reports missing data without exposing commands', async () => {
    const { mock, commands } = createVscodeMock();
    mock.workspace.fs.readFile = async () => { throw new Error('File not found'); };
    const extension = loadWithVscodeMock('../src/extension', mock);
    await strict_1.default.rejects(extension.activate(createContext()), /HexLang 数据未加载/);
    strict_1.default.equal(commands.size, 0);
});
(0, node_test_1.test)('activate waits for provider initialization before exposing commands', async () => {
    const { mock, commands, panels } = createVscodeMock();
    const read = deferred();
    mock.workspace.fs.readFile = () => read.promise;
    const extension = loadWithVscodeMock('../src/extension', mock);
    let completed = false;
    const activation = Promise.resolve(extension.activate(createContext()))
        .then(() => { completed = true; });
    await Promise.resolve();
    const completedBeforeLoad = completed;
    const commandsBeforeLoad = commands.size;
    read.resolve(encodeJson(createHexData()));
    await activation;
    strict_1.default.equal(completedBeforeLoad, false);
    strict_1.default.equal(commandsBeforeLoad, 0);
    strict_1.default.equal(commands.size, 4);
    await commands.get('hexlang.showDashboard')?.();
    strict_1.default.match(panels[0].webview.html, /就绪/);
    strict_1.default.match(panels[0].webview.html, /hex64_full\.json/);
});
//# sourceMappingURL=initialization.test.js.map