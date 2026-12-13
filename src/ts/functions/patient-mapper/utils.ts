type EventCallback = (data?: any) => void

class PmEventEmitter {
    private listeners = new Map<string, Set<EventCallback>>()

    on(name: string, callback: EventCallback): () => void {
        if (!this.listeners.has(name)) {
            this.listeners.set(name, new Set())
        }
        this.listeners.get(name)!.add(callback)
        return () => this.off(name, callback)
    }

    off(name: string, callback: EventCallback): void {
        const set = this.listeners.get(name)
        if (set) {
            set.delete(callback)
            if (set.size === 0) this.listeners.delete(name)
        }
    }

    emit(name: string, data: any = {}): void {
        const set = this.listeners.get(name)
        if (set) {
            [...set].forEach(cb => {
                try {
                    cb(data)
                } catch (err) {
                    console.error(`Error in event '${name}':`, err)
                }
            })
        }
    }
}

export const pm_events = new PmEventEmitter()

export const pm_utils = {
    id(): string {
        return crypto.randomUUID()
    },

    sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms))
    },

    random_range(min: number, max: number): number {
        return min + Math.floor(Math.random() * (max - min + 1))
    },

    escape_html(str: string): string {
        return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    },

    decode_html_entities(str: string): string {
        if (!str) return ''
        const txt = document.createElement('textarea')
        txt.innerHTML = str
        return txt.value
    },

    format_leading_zeros(val: string | number, pad: number = 3): string {
        const num_str = String(val)
        if (num_str.startsWith('-')) {
            return '-' + num_str.slice(1).padStart(pad, '0')
        }
        return num_str.padStart(pad, '0')
    },

    to_local_iso_string(date: Date = new Date()): string {
        if (!(date instanceof Date) || isNaN(date.getTime())) {
            return ''
        }
        const offset_ms = date.getTimezoneOffset() * 60 * 1000
        const local_time = new Date(date.getTime() - offset_ms)
        return local_time.toISOString().slice(0, -1)
    },

    format_compact_countdown(time_left_ms: number): string {
        const safe_ms = Math.max(0, time_left_ms)
        const total_minutes = Math.floor(safe_ms / (1000 * 60))
        const total_hours = Math.floor(total_minutes / 60)
        const days = Math.floor(total_hours / 24)
        const hours = total_hours % 24
        const minutes = total_minutes % 60
        const parts: string[] = []
        if (days > 0) parts.push(`${days}d`)
        if (hours > 0 || days > 0) parts.push(`${hours}h`)
        parts.push(`${minutes}m`)
        return parts.join(' ')
    },

    format_date_variants(date_input: string | Date | null): { short: string; long: string; time: string; longtime: string } {
        if (!date_input) {
            return { short: '--', long: '--', time: '--', longtime: '--' }
        }
        const date = date_input instanceof Date ? date_input : new Date(date_input)
        if (isNaN(date.getTime())) {
            return { short: '--', long: '--', time: '--', longtime: '--' }
        }
        const long = date.toLocaleDateString('en-GB', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            year: 'numeric',
        })
        const short = long.replace(/\s\d{4}$/, '')
        const time = date.toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        })
        const longtime = (long && time) ? `${long} ${time}` : '--'
        return { short, long, time, longtime }
    },

    format_full_timestamp(ms: number | string | null): string {
        if (!ms) return '--'
        const d = typeof ms === 'number' ? new Date(ms) : new Date(ms)
        if (isNaN(d.getTime())) return '--'
        return new Intl.DateTimeFormat('en-GB', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        }).format(d).replace(',', '')
    },

    get_valid_value<T>(val: any, fallback: T): T {
        if (val === null || val === undefined) return fallback
        const clean_str = String(val).trim()
        const lower_str = clean_str.toLowerCase()
        if (
            lower_str === '' ||
            lower_str === 'null' ||
            lower_str === 'undefined' ||
            lower_str === '-' ||
            lower_str === '??'
        ) {
            return fallback
        }
        return (typeof val === 'number' ? val : clean_str) as T
    },

    format_name_with_title(raw_name: string | null): string | null {
        if (!raw_name || typeof raw_name !== 'string' || !raw_name.trim().length) return null
        const [name_part, ...rest_parts] = raw_name.split(',')
        const title_part = rest_parts.join(',').trim()
        let name = name_part.trim()

        const starts_with_dr = /^dr(?:\.|\b)/i.test(name)
        if (starts_with_dr) {
            name = name.replace(/^dr(?:\.|\b)\s*/i, '')
        }

        const formatted_name = name
            .toLowerCase()
            .replace(/(?:^|[\s\-\'])\S/g, match => match.toUpperCase())

        const prefix = starts_with_dr ? 'dr. ' : ''
        const suffix = title_part ? `, ${title_part}` : ''
        return `${prefix}${formatted_name}${suffix}`.trim()
    },

    async copy_to_clipboard(text: string, feedback_el?: HTMLElement | null, copied_text: string = 'Copied!'): Promise<boolean> {
        if (!text) return false
        try {
            await navigator.clipboard.writeText(text)
            if (feedback_el && feedback_el.tagName === 'BUTTON') {
                const orig = feedback_el.textContent || ''
                feedback_el.textContent = copied_text
                setTimeout(() => {
                    feedback_el.textContent = orig
                }, 1000)
            }
            return true
        } catch {
            return false
        }
    },
}
