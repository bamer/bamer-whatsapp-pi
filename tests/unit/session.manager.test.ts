import { SessionManager } from '../../src/services/session.manager.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

describe('SessionManager', () => {
    let sessionManager: SessionManager;
    let dataDir: string;

    beforeEach(async () => {
        dataDir = await mkdtemp(join(tmpdir(), 'whatsapp-pi-session-'));
        sessionManager = new SessionManager(dataDir);
    });

    afterEach(async () => {
        await rm(dataDir, { recursive: true, force: true });
    });

    it('should initialize with logged-out status', () => {
        expect(sessionManager.getStatus()).toBe('logged-out');
    });

    it('should set and get status', async () => {
        await sessionManager.setStatus('connected');
        expect(sessionManager.getStatus()).toBe('connected');
    });

    it('should clear session directory and recreate auth folder', async () => {
        const authDir = sessionManager.getAuthStateDir();
        sessionManager.setStatus('connected');
        
        await sessionManager.deleteAuthState();
        
        expect(sessionManager.getStatus()).toBe('logged-out');
        
        let exists = true;
        try {
            await access(authDir);
        } catch {
            exists = false;
        }
        expect(exists).toBe(true);
    });

    it('should remember auth state once credentials exist on disk', async () => {
        await mkdir(sessionManager.getAuthStateDir(), { recursive: true });
        await writeFile(join(sessionManager.getAuthStateDir(), 'creds.json'), '{}');
        await sessionManager.markAuthStateAvailable();
        expect(await sessionManager.isRegistered()).toBe(true);
    });

    it('should not trust stale config when credentials are missing from disk', async () => {
        await sessionManager.markAuthStateAvailable();

        expect(await sessionManager.isRegistered()).toBe(false);
    });

    it('should not save stale missing auth state when credentials exist on disk', async () => {
        await mkdir(sessionManager.getAuthStateDir(), { recursive: true });
        await writeFile(join(sessionManager.getAuthStateDir(), 'creds.json'), '{}');

        await sessionManager.setStatus('disconnected');

        const config = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(config.hasAuthState).toBe(true);
        expect(await sessionManager.isRegistered()).toBe(true);
    });

    it('keeps a removed contact removed across a disk merge', async () => {
        // Regression: saveConfig() merges the on-disk allowList back in so
        // concurrent sessions never lose each other's additions. That merge
        // also resurrected removed entries, so removal silently did nothing.
        await sessionManager.addNumber('+111', 'Ana');
        await sessionManager.addNumber('+222', 'Bob');
        await sessionManager.removeNumber('+111');

        const config = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(config.allowList.map((c: any) => c.number)).toEqual(['+222']);

        // A second session writing must not bring it back either.
        const other = new SessionManager(dataDir);
        await other.ensureInitialized();
        await other.addNumber('+333');
        const after = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(after.allowList.map((c: any) => c.number)).not.toContain('+111');
    });

    it('re-adds a contact that was removed earlier in the same session', async () => {
        await sessionManager.addNumber('+111', 'Ana');
        await sessionManager.removeNumber('+111');
        await sessionManager.addNumber('+111', 'Ana again');

        const config = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(config.allowList.map((c: any) => c.number)).toContain('+111');
    });

    it('should recover and rewrite a config file with trailing data', async () => {
        const configPath = join(dataDir, 'config.json');
        await writeFile(configPath, [
            '{',
            '  "allowList": [{ "number": "+1234567890", "name": "Ana" }, { "number": "120363012345@g.us", "name": "Team" }],',
            '  "allowedGroups": [],',
            '  "ignoredNumbers": [],',
            '  "status": "connected",',
            '  "hasAuthState": false,',
            '  "openaiKey": "",',
            '  "visionModel": "gpt-4o"',
            '} trailing-data'
        ].join('\n'));

        await sessionManager.ensureInitialized();

        expect(sessionManager.getAllowList()).toEqual([{ number: '+1234567890', name: 'Ana' }]);
        expect(sessionManager.getAllowedGroups()).toEqual([{ number: '120363012345@g.us', name: 'Team' }]);
        expect(sessionManager.getStatus()).toBe('disconnected');
        const rewrittenConfig = await readFile(configPath, 'utf-8');
        expect(() => JSON.parse(rewrittenConfig)).not.toThrow();
    });

    it('should clean up stale config temp files during initialization', async () => {
        const staleTempPath = join(dataDir, 'config.json.123.456.tmp');
        const unrelatedTempPath = join(dataDir, 'other.json.123.456.tmp');
        await writeFile(staleTempPath, 'stale');
        await writeFile(unrelatedTempPath, 'keep');

        await sessionManager.ensureInitialized();

        await expect(access(staleTempPath)).rejects.toThrow();
        await expect(access(unrelatedTempPath)).resolves.toBeUndefined();
    });

    it('should manage allowed groups separately from allowed numbers', async () => {
        const groupJid = '120363012345@g.us';
        await sessionManager.addAllowedGroup(groupJid, 'Team');

        expect(sessionManager.isAllowedGroup(groupJid)).toBe(true);
        expect(sessionManager.isConversationAllowed(groupJid)).toBe(true);
        expect(sessionManager.isAllowed(groupJid)).toBe(false);
        expect(sessionManager.getAllowList()).toEqual([]);
        expect(sessionManager.getAllowedGroups()).toEqual([{ number: groupJid, name: 'Team' }]);

        await sessionManager.removeAllowedGroup(groupJid);
        expect(sessionManager.isAllowedGroup(groupJid)).toBe(false);
    });

    it('should store and retrieve contact names', async () => {
        const num = '+1234567890';
        const name = 'John Doe';
        
        await sessionManager.addNumber(num, name);
        const allowList = sessionManager.getAllowList();
        
        expect(allowList).toHaveLength(1);
        expect(allowList[0].number).toBe(num);
        expect(allowList[0].name).toBe(name);
    });

    it('should add and remove an alias for an existing allowed number', async () => {
        const num = '+1234567890';
        const alias = 'My Contact';

        await sessionManager.addNumber(num);
        await sessionManager.setAllowedContactAlias(num, alias);

        let allowList = sessionManager.getAllowList();
        expect(allowList[0].name).toBe(alias);

        await sessionManager.removeAllowedContactAlias(num);
        allowList = sessionManager.getAllowList();
        expect(allowList[0].name).toBeUndefined();
    });

    it('should add and remove an alias for an existing allowed group', async () => {
        const groupJid = '120363012345@g.us';
        const alias = 'Team Chat';

        await sessionManager.addAllowedGroup(groupJid);
        await sessionManager.setAllowedGroupAlias(groupJid, alias);

        let allowedGroups = sessionManager.getAllowedGroups();
        expect(allowedGroups[0].name).toBe(alias);

        await sessionManager.removeAllowedGroupAlias(groupJid);
        allowedGroups = sessionManager.getAllowedGroups();
        expect(allowedGroups[0].name).toBeUndefined();
    });

    it('should ignore legacy passive reaction mode when loading groups', async () => {
        const configPath = join(dataDir, 'config.json');
        await writeFile(configPath, JSON.stringify({
            allowList: [],
            allowedGroups: [{ number: '120363012345@g.us', name: 'Team', reactionMode: 'passive' }],
            ignoredNumbers: [],
            status: 'connected',
            hasAuthState: false,
            openaiKey: '',
            visionModel: 'gpt-4o'
        }, null, 2));

        await sessionManager.ensureInitialized();

        expect(sessionManager.getAllowedGroups()).toEqual([{ number: '120363012345@g.us', name: 'Team' }]);
    });

    it('merges disk-only allowList entries and fields back when saving (multi-session safety)', async () => {
        const configPath = join(dataDir, 'config.json');
        await writeFile(configPath, JSON.stringify({
            allowList: [{ number: '+1111111111', name: 'Loaded', languages: 'lo,en' }],
            allowedGroups: [{ number: '120363012345@g.us', name: 'Team', languages: 'fr' }],
            ignoredNumbers: [],
            status: 'logged-out',
            hasAuthState: false,
            openaiKey: '',
            visionModel: 'gpt-4o'
        }, null, 2));

        // A STALE session loaded before the languages were added: its memory
        // still has the entries without the languages field.
        await sessionManager.ensureInitialized();
        sessionManager.getAllowList()[0].languages = undefined;

        // Simulate another session enriching the config on disk meanwhile.
        await writeFile(configPath, JSON.stringify({
            allowList: [{ number: '+1111111111', name: 'Loaded', languages: 'lo,en' }],
            allowedGroups: [{ number: '120363012345@g.us', name: 'Team', languages: 'fr' }],
            ignoredNumbers: [],
            status: 'logged-out',
            hasAuthState: false,
            openaiKey: '',
            visionModel: 'gpt-4o'
        }, null, 2));

        // Saving from the stale session must NOT drop the disk-only fields.
        await sessionManager.saveConfig();

        const saved = JSON.parse(await readFile(configPath, 'utf-8'));
        expect(saved.allowList[0].languages).toBe('lo,en');
        expect(saved.allowedGroups[0].languages).toBe('fr');
    });

    it('keeps disk-only contacts added by another session when saving', async () => {
        const configPath = join(dataDir, 'config.json');
        await writeFile(configPath, JSON.stringify({
            allowList: [{ number: '+1111111111', name: 'Loaded' }],
            allowedGroups: [],
            ignoredNumbers: [],
            status: 'logged-out',
            hasAuthState: false,
            openaiKey: '',
            visionModel: 'gpt-4o'
        }, null, 2));
        await sessionManager.ensureInitialized();

        // Another session adds a contact on disk while ours is open.
        await writeFile(configPath, JSON.stringify({
            allowList: [
                { number: '+1111111111', name: 'Loaded' },
                { number: '+9999999999', name: 'Added Elsewhere' }
            ],
            allowedGroups: [],
            ignoredNumbers: [],
            status: 'logged-out',
            hasAuthState: false,
            openaiKey: '',
            visionModel: 'gpt-4o'
        }, null, 2));

        await sessionManager.addNumber('+2222222222', 'Local');
        await sessionManager.saveConfig();

        const saved = JSON.parse(await readFile(configPath, 'utf-8'));
        const numbers = saved.allowList.map((c: any) => c.number).sort();
        expect(numbers).toEqual(['+1111111111', '+2222222222', '+9999999999']);
    });

    it('should not reload config and overwrite in-memory allow-lists after initialization', async () => {
        const configPath = join(dataDir, 'config.json');
        await writeFile(configPath, JSON.stringify({
            allowList: [{ number: '+1111111111', name: 'Loaded' }],
            allowedGroups: [{ number: '120363012345@g.us', name: 'Loaded Group' }],
            ignoredNumbers: [],
            status: 'logged-out',
            hasAuthState: false,
            openaiKey: '',
            visionModel: 'gpt-4o'
        }, null, 2));

        await sessionManager.ensureInitialized();
        await sessionManager.addNumber('+2222222222', 'Live Contact');
        await sessionManager.addAllowedGroup('120363999999@g.us', 'Live Group');

        await writeFile(configPath, JSON.stringify({
            allowList: [{ number: '+1111111111', name: 'Stale' }],
            allowedGroups: [{ number: '120363012345@g.us', name: 'Stale Group' }],
            ignoredNumbers: [],
            status: 'logged-out',
            hasAuthState: false,
            openaiKey: '',
            visionModel: 'gpt-4o'
        }, null, 2));

        await sessionManager.ensureInitialized();

        expect(sessionManager.getAllowList()).toEqual([
            { number: '+1111111111', name: 'Loaded' },
            { number: '+2222222222', name: 'Live Contact' }
        ]);
        expect(sessionManager.getAllowedGroups()).toEqual([
            { number: '120363012345@g.us', name: 'Loaded Group' },
            { number: '120363999999@g.us', name: 'Live Group' }
        ]);
    });
});

describe('SessionManager — reply-enabled groups', () => {
    let dataDir: string;
    let sessionManager: SessionManager;

    beforeEach(async () => {
        dataDir = await mkdtemp(join(tmpdir(), 'whatsapp-pi-reply-groups-'));
        sessionManager = new SessionManager(dataDir);
    });

    afterEach(async () => {
        await rm(dataDir, { recursive: true, force: true });
    });

    it('migrates allowed groups except FAMILLE and persists replyGroups', async () => {
        const myPy = '120363409409770410@g.us';
        const famille = '33783420742-1540048029@g.us';
        const pinup = '120363431078352783@g.us';
        const configPath = join(dataDir, 'config.json');
        await writeFile(configPath, JSON.stringify({
            allowList: [],
            allowedGroups: [{ number: myPy }, { number: famille }, { number: pinup }],
            updateList: []
        }));

        await sessionManager.ensureInitialized();

        expect(sessionManager.getReplyGroups().map(c => c.number)).toEqual([myPy, pinup]);
        expect(sessionManager.isReplyEnabledGroup(famille)).toBe(false);
        expect(sessionManager.isConversationAllowed(famille)).toBe(true); // history remains enabled
        const saved = JSON.parse(await readFile(configPath, 'utf-8'));
        expect(saved.replyGroups.map((c: any) => c.number)).toEqual([myPy, pinup]);
    });

    it('respects an explicitly empty replyGroups list instead of migrating again', async () => {
        const configPath = join(dataDir, 'config.json');
        await writeFile(configPath, JSON.stringify({
            allowedGroups: [{ number: '120363409409770410@g.us' }],
            replyGroups: []
        }));

        await sessionManager.ensureInitialized();

        expect(sessionManager.getReplyGroups()).toEqual([]);
    });

    it('persists the incoming read-receipt preference across reloads', async () => {
        await sessionManager.ensureInitialized();
        expect(sessionManager.getMarkIncomingAsRead()).toBe(true);

        await sessionManager.setMarkIncomingAsRead(false);

        const saved = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(saved.markIncomingAsRead).toBe(false);
        const reloaded = new SessionManager(dataDir);
        await reloaded.ensureInitialized();
        expect(reloaded.getMarkIncomingAsRead()).toBe(false);
    });

    it('does not let a stale session overwrite the read-receipt preference', async () => {
        const stale = new SessionManager(dataDir);
        await stale.ensureInitialized();
        await sessionManager.ensureInitialized();

        await sessionManager.setMarkIncomingAsRead(false);
        await stale.setAutoConnect(true);

        const saved = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(saved.markIncomingAsRead).toBe(false);
    });

    it('adds and removes a reply-enabled group in memory and on disk', async () => {
        const groupJid = '120363409409770410@g.us';
        await sessionManager.ensureInitialized();
        await sessionManager.addReplyGroup(groupJid, 'My Py');

        expect(sessionManager.isReplyEnabledGroup(groupJid)).toBe(true);
        expect(sessionManager.isConversationAllowed(groupJid)).toBe(true);
        let saved = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(saved.replyGroups).toEqual([{ number: groupJid, name: 'My Py' }]);

        await sessionManager.removeReplyGroup(groupJid);

        expect(sessionManager.isReplyEnabledGroup(groupJid)).toBe(false);
        saved = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf-8'));
        expect(saved.replyGroups).toEqual([]);
    });
});
