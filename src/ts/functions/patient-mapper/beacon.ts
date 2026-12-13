interface BeaconEntry {
    timestamp: string
    type: 'log' | 'warn' | 'error'
    message: string
}

export class PmBeacon {
    static is_active = false
    static max_logs = 500
    static logs: BeaconEntry[] = []

    static init(): void {
        if (this.is_active) return
        this.is_active = true
        const log_types = ['log', 'error', 'warn'] as const
        log_types.forEach(type => {
            const original = console[type]
            console[type] = (...args: any[]) => {
                const entry: BeaconEntry = {
                    timestamp: new Date().toLocaleTimeString([], { hour12: false }),
                    type,
                    message: args.map(arg => {
                        try {
                            let text = ''
                            if (arg instanceof Error) {
                                text = arg.stack || arg.message
                            } else if (typeof arg === 'object' && arg !== null) {
                                text = JSON.stringify(arg, null, 2)
                            } else {
                                text = String(arg)
                            }
                            return text.length > 1000 ? text.substring(0, 1000) + '...' : text
                        } catch {
                            return '[Unserializable Object]'
                        }
                    }).join(' '),
                }
                this.logs.push(entry)
                if (this.logs.length > this.max_logs) this.logs.shift()
                original.apply(console, args)
            }
        })
    }

    static clear(): void {
        this.logs = []
    }

    static render(target: HTMLElement | null): void {
        if (!target) return
        const colors = {
            log: '#ffffff',
            warn: '#ffcc00',
            error: '#ff5f56',
        }
        target.innerHTML = this.logs.map(log => `
            <div class="pm-beacon-entry">
                <span class="pm-beacon-time">[${log.timestamp}]</span>
                <span class="pm-beacon-type" style="color: ${colors[log.type]}">${log.type.toUpperCase()}:</span>
                <pre class="pm-beacon-msg" style="color: ${colors[log.type]}">${log.message}</pre>
            </div>
        `).join('')
        target.scrollTop = target.scrollHeight
    }
}
