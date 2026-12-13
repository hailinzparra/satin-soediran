import { SatinCoreFunction } from '../../types/functions/core'
import { PatientMapperApp } from './ui/app'

const LAUNCHER_HOST_ID = '__satin_pm_launcher_root__'

export class PatientMapperFunction extends SatinCoreFunction {
    private host: HTMLDivElement | null = null
    private app: PatientMapperApp | null = null

    init(): void {
        // Initialized on apply()
    }

    apply(): void {
        const enabled = this.engine.get_settings().global_enable_patient_mapper === true
        if (!enabled) {
            this.reset()
            return
        }

        if (this.host && document.getElementById(LAUNCHER_HOST_ID)) {
            return
        }

        this.mount()
    }

    private mount(): void {
        const existing = document.getElementById(LAUNCHER_HOST_ID)
        if (existing) existing.remove()

        const host = document.createElement('div')
        host.id = LAUNCHER_HOST_ID

        const target = document.body || document.documentElement
        if (!target) return

        target.appendChild(host)
        this.host = host
        this.app = new PatientMapperApp(this.engine, host)
    }

    reset(): void {
        if (this.host) {
            this.host.remove()
            this.host = null
            this.app = null
        } else {
            document.getElementById(LAUNCHER_HOST_ID)?.remove()
        }
    }
}
