import { SessionManager } from '../../src/services/session.manager.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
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