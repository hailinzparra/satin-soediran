import { Log } from '../../utils/logger'

const ENCODED_FIREBASE_CONFIG = [
    'eyJhcGlLZXkiOiJBSXphU3lEODMzdGtLSEk3S1hXRFdKNTlSWVJ6TXY0aGN5TGQ5cmsiLCJhdXRoRG9tYWluIjoibHVtaWZpbGxldC5maXJlYmFzZW',
    'FwcC5jb20iLCJkYXRhYmFzZVVSTCI6Imh0dHBzOi8vbHVtaWZpbGxldC1kZWZhdWx0LXJ0ZGIuYXNpYS1zb3V0aGVhc3QxLmZpcmViYXNlZGF0YWJh',
    'c2UuYXBwIiwicHJvamVjdElkIjoibHVtaWZpbGxldCIsInN0b3JhZ2VCdWNrZXQiOiJsdW1pZmlsbGV0LmZpcmViYXNlc3RvcmFnZS5hcHAiLCJtZX',
    'NzYWdpbmdTZW5kZXJJZCI6Ijg3NDAxNjY5OTgzMyIsImFwcElkIjoiMTo4NzQwMTY2OTk4MzM6d2ViOmQ0M2E2MTk1Y2M3NjNmOGQzMzcyNjgifQ==',
].join('')

export class PmFirebaseVault {
    private static app: any = null
    private static db: any = null
    private static instance_name = 'patient-mapper'

    static init(): void {
        if (this.db) return
        try {
            if (typeof firebase === 'undefined') {
                Log.warn('Firebase SDK not loaded.')
                return
            }
            const config = JSON.parse(atob(ENCODED_FIREBASE_CONFIG))
            const existing = firebase.apps.find((a: any) => a.name === this.instance_name)
            this.app = existing || firebase.initializeApp(config, this.instance_name)
            this.db = this.app.database()
            this.db.INTERNAL?.forceWebSockets?.(true)
        } catch (err) {
            Log.error('PmFirebaseVault failed to initialize:', err)
        }
    }

    static async upload(path: string, data: any): Promise<void> {
        this.init()
        if (!this.db) throw new Error('Firebase database is not initialized.')
        await this.db.ref(`${this.instance_name}/${path}`).set(data)
    }

    static async download(path: string): Promise<any> {
        this.init()
        if (!this.db) throw new Error('Firebase database is not initialized.')
        const snap = await this.db.ref(`${this.instance_name}/${path}`).once('value')
        return snap.val()
    }

    static async discard(path: string): Promise<void> {
        this.init()
        if (!this.db) throw new Error('Firebase database is not initialized.')
        await this.db.ref(`${this.instance_name}/${path}`).set(null)
    }

    static async remove(path: string): Promise<void> {
        this.init()
        if (!this.db) throw new Error('Firebase database is not initialized.')
        await this.db.ref(`${this.instance_name}/${path}`).remove()
    }
}
