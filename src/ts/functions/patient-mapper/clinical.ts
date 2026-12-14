import {
    ClinicalNoteContent,
    ClinicalNoteCreator,
    ClinicalNoteData,
    ClinicalNoteVerification,
    PatientData,
    PatientListData,
} from '../../types/functions/patient-mapper'
import { pm_utils } from './utils'
import { PmFirebaseVault } from './vault'

export class Patient {
    static GENDER_MAP: Record<number, { long: string; short: string }> = {
        0: { long: 'Female', short: 'F' },
        1: { long: 'Male', short: 'M' },
    }
    static FEMALE = 0
    static MALE = 1
    static STATUS = {
        INACTIVE: 'Inactive',
        ACTIVE: 'Active',
        DISCHARGED: 'Discharged',
    }

    id: string
    hid: number
    rec_id: string | null
    mrn: string | null
    name: string | null
    dob: string | null
    gender: number | null
    dx: string | null
    room_id: string | null
    bed_name: string | null
    doc_id: string | null
    adm_date: string | null
    dis_date: string | null
    last_updated: number

    constructor(init: Partial<PatientData> & Record<string, any> = {}) {
        const raw_rec = init.rec_id ?? init.recId ?? null
        const raw_mrn = init.mrn ?? null
        const raw_room = init.room_id ?? init.roomId ?? null
        const raw_doc = init.doc_id ?? init.docId ?? null
        this.id = init.id || pm_utils.id()
        this.hid = init.hid ?? 0
        this.rec_id = raw_rec !== null && raw_rec !== '' ? String(raw_rec).trim() : null
        this.mrn = raw_mrn !== null && raw_mrn !== '' ? String(raw_mrn).trim() : null
        this.name = init.name ?? null
        this.dob = init.dob ?? null
        this.gender = init.gender ?? null
        this.dx = init.dx ?? null
        this.room_id = raw_room !== null && raw_room !== '' ? String(raw_room).trim() : null
        this.bed_name = init.bed_name ?? init.bedName ?? null
        this.doc_id = raw_doc !== null && raw_doc !== '' ? String(raw_doc).trim() : null
        this.adm_date = init.adm_date ?? init.admDate ?? null
        this.dis_date = init.dis_date ?? init.disDate ?? null
        this.last_updated = init.last_updated ?? init.lastUpdated ?? Date.now()
    }

    update(new_data: Partial<PatientData>): void {
        Object.assign(this, new_data)
        this.last_updated = Date.now()
    }

    to_json(): PatientData {
        return {
            id: this.id,
            hid: this.hid,
            rec_id: this.rec_id,
            mrn: this.mrn,
            name: this.name,
            dob: this.dob,
            gender: this.gender,
            dx: this.dx,
            room_id: this.room_id,
            bed_name: this.bed_name,
            doc_id: this.doc_id,
            adm_date: this.adm_date,
            dis_date: this.dis_date,
            last_updated: this.last_updated,
        }
    }

    to_wire_json(): Record<string, any> {
        return {
            id: this.id,
            hid: this.hid,
            recId: this.rec_id,
            mrn: this.mrn,
            name: this.name,
            dob: this.dob,
            gender: this.gender,
            dx: this.dx,
            roomId: this.room_id,
            bedName: this.bed_name,
            docId: this.doc_id,
            admDate: this.adm_date,
            disDate: this.dis_date,
            lastUpdated: this.last_updated,
        }
    }

    get age_metrics() {
        if (!this.dob) return null
        const birth_date = new Date(this.dob)
        const today = new Date()
        if (isNaN(birth_date.getTime())) return null

        let years = today.getFullYear() - birth_date.getFullYear()
        let months = today.getMonth() - birth_date.getMonth()
        let days = today.getDate() - birth_date.getDate()

        if (days < 0) {
            const prev_month = new Date(today.getFullYear(), today.getMonth(), 0)
            days += prev_month.getDate()
            months--
        }
        if (months < 0) {
            months += 12
            years--
        }

        return { y: Math.max(0, years), m: Math.max(0, months), d: Math.max(0, days) }
    }

    get los_metrics() {
        if (!this.adm_date) return null
        const start = new Date(this.adm_date)
        const is_discharged = !!this.dis_date
        const end = is_discharged ? new Date(this.dis_date!) : new Date()
        if (isNaN(start.getTime()) || isNaN(end.getTime())) return null

        const total_ms = end.getTime() - start.getTime()
        if (total_ms < 0) return { d: 0, h: 0, is_discharged }

        const total_hours = Math.floor(total_ms / (1000 * 60 * 60))
        return {
            d: Math.floor(total_hours / 24),
            h: total_hours % 24,
            is_discharged,
        }
    }

    process_name(raw_name: string | null): string | null {
        if (!raw_name || !raw_name.trim().length) return null
        return raw_name
            .toLowerCase()
            .replace(/(?:^|[\s\-\'])\S/g, match => match.toUpperCase())
    }

    get_gender_text(): { long: string; short: string } {
        const idx = pm_utils.get_valid_value(this.gender, null as number | null)
        if (idx !== null && Patient.GENDER_MAP[idx] !== undefined) {
            return Patient.GENDER_MAP[idx]
        }
        return { long: 'Tidak Diketahui', short: '?' }
    }

    get_ui_display_data() {
        const v = pm_utils.get_valid_value
        const rec_id = v(this.rec_id, '??')
        const mrn = v(this.mrn, '??')
        const bed_name = v(this.bed_name, '??')
        const clean_name = v(this.name, null as string | null)
        const name = clean_name ? (this.process_name(clean_name) || '??') : '??'
        const dx = v(this.dx, '??')
        const gender = this.get_gender_text().short
        const adm_text = pm_utils.format_date_variants(this.adm_date)
        const dis_text = pm_utils.format_date_variants(this.dis_date)
        const status = this.dis_date ? Patient.STATUS.DISCHARGED : Patient.STATUS.ACTIVE
        const last_up = pm_utils.format_full_timestamp(this.last_updated)

        let age = '??y'
        const age_obj = this.age_metrics
        if (age_obj) {
            age = `${age_obj.y}y, ${age_obj.m}m, ${age_obj.d}d`
        }

        let los = { text: '??', is_fresh: false }
        const los_obj = this.los_metrics
        if (los_obj) {
            const text = `${los_obj.d}d ${los_obj.h}h`
            const hours_total = (los_obj.d * 24) + los_obj.h
            los = { text, is_fresh: hours_total < 24 && !los_obj.is_discharged }
        }

        return { rec_id, mrn, bed_name, name, age, dx, los, gender, adm_text, dis_text, status, last_up }
    }

    to_clipboard_string(): string {
        const ui = this.get_ui_display_data()
        return `${ui.bed_name}/${ui.gender}/${ui.name}/${ui.mrn}/${ui.age}/${ui.dx} [${ui.los.text}]`
    }

    static is_similar(p1: Patient | PatientData | null, p2: Patient | PatientData | null): boolean {
        if (!p1 || !p2) return false
        const d1 = p1 instanceof Patient ? p1.to_json() : p1
        const d2 = p2 instanceof Patient ? p2.to_json() : p2
        const clean = (val: any) => String(val ?? '').trim().toLowerCase()
        return (
            clean(d1.hid) === clean(d2.hid) &&
            clean(d1.rec_id) === clean(d2.rec_id) &&
            clean(d1.mrn) === clean(d2.mrn) &&
            clean(d1.name) === clean(d2.name) &&
            clean(d1.dob) === clean(d2.dob) &&
            clean(d1.gender) === clean(d2.gender) &&
            clean(d1.room_id) === clean(d2.room_id) &&
            clean(d1.bed_name) === clean(d2.bed_name) &&
            clean(d1.doc_id) === clean(d2.doc_id) &&
            clean(d1.adm_date) === clean(d2.adm_date) &&
            clean(d1.dis_date) === clean(d2.dis_date)
        )
    }
}

export class PatientList {
    id: string
    name: string
    patients: Patient[]
    room_order: string[]
    patient_order_map: Record<string, string[]>

    constructor(init: Partial<PatientListData> & { name: string }) {
        this.id = init.id || pm_utils.id()
        this.name = init.name
        this.patients = (init.patients || []).map(p => p instanceof Patient ? p : new Patient(p))
        this.room_order = init.room_order || []
        this.patient_order_map = init.patient_order_map || {}
        this.clean_up_metadata()
    }

    clean_up_metadata(): void {
        const active_room_ids = new Set<string>()
        const active_patient_ids = new Set(this.patients.map(p => p.id))
        const current_groupings: Record<string, string[]> = {}

        this.patients.forEach(p => {
            if (!p.room_id) return
            active_room_ids.add(p.room_id)
            if (!current_groupings[p.room_id]) current_groupings[p.room_id] = []
            current_groupings[p.room_id].push(p.id)
        })

        this.room_order = this.room_order.filter(room_id => active_room_ids.has(room_id))
        active_room_ids.forEach(room_id => {
            if (!this.room_order.includes(room_id)) {
                this.room_order.push(room_id)
            }
        })

        const new_order_map: Record<string, string[]> = {}
        this.room_order.forEach(room_id => {
            const existing = this.patient_order_map[room_id] || []
            const active = current_groupings[room_id] || []
            const updated = existing.filter(id => active.includes(id) && active_patient_ids.has(id))
            const additions = active.filter(id => !updated.includes(id))
            new_order_map[room_id] = [...updated, ...additions]
        })
        this.patient_order_map = new_order_map
    }

    add_patient(patient_data: Patient | PatientData): Patient {
        const new_patient = patient_data instanceof Patient ? patient_data : new Patient(patient_data)
        this.patients.push(new_patient)
        this.clean_up_metadata()
        return new_patient
    }

    remove_patient(patient_id: string): void {
        this.patients = this.patients.filter(p => p.id !== patient_id)
        this.clean_up_metadata()
    }

    get_patient(patient_id: string): Patient | undefined {
        return this.patients.find(p => p.id === patient_id)
    }

    find_duplicate(patient_data: Patient | PatientData): Patient | undefined {
        const target = patient_data instanceof Patient ? patient_data : new Patient(patient_data)
        return this.patients.find(existing => Patient.is_similar(existing, target))
    }

    to_json(): PatientListData {
        return {
            id: this.id,
            name: this.name,
            patients: this.patients.map(p => p.to_json()),
            room_order: this.room_order,
            patient_order_map: this.patient_order_map,
        }
    }

    to_wire_json(): Record<string, any> {
        return {
            id: this.id,
            name: this.name,
            patients: this.patients.map(p => p.to_wire_json()),
            roomOrder: this.room_order,
            patientOrderMap: this.patient_order_map,
        }
    }

    static from_json(data: (Partial<PatientListData> & Record<string, any>)): PatientList {
        return new PatientList({
            id: data.id,
            name: data.name || 'Untitled',
            patients: data.patients || [],
            room_order: data.room_order ?? data.roomOrder ?? [],
            patient_order_map: data.patient_order_map ?? data.patientOrderMap ?? {},
        })
    }

    static filter_duplicates(patients: (Patient | PatientData)[]): Patient[] {
        const unique: Patient[] = []
        patients.forEach(curr => {
            const target = curr instanceof Patient ? curr : new Patient(curr)
            if (!unique.some(ex => Patient.is_similar(ex, target))) {
                unique.push(target)
            }
        })
        return unique
    }

    static get_last_updated_text(list: PatientList | PatientListData): string {
        const patients = list?.patients || []
        if (patients.length === 0) return 'No records found'
        const timestamps = patients.map(p => Number(p.last_updated)).filter(t => !isNaN(t) && t > 0)
        if (timestamps.length === 0) return 'No recent updates'
        return pm_utils.format_full_timestamp(Math.max(...timestamps))
    }

    private static get_cipher_key(): string {
        const k = '2d3e5f6g9h0i1j4k7l2m5n8o1p4q7r0s3t6u9v2w5x8y1z4a7b0c3d6e9f2g5h8i'
        return k.split('').reverse().map(c => String.fromCharCode(c.charCodeAt(0) - 1)).join('').substring(0, 64)
    }

    private static encrypt_export(raw: string): string {
        const key = PatientList.get_cipher_key()
        const chars = Array.from(raw).map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(i % key.length)))
        return btoa(chars.join(''))
    }

    private static decrypt_export(encoded: string): string {
        const key = PatientList.get_cipher_key()
        const text = atob(encoded)
        const chars = Array.from(text).map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(i % key.length)))
        return chars.join('')
    }

    static save_to_device(list: PatientList | PatientListData): void {
        const instance = list instanceof PatientList ? list : PatientList.from_json(list)
        const list_data = instance.to_wire_json()
        const export_data = {
            listData: list_data,
            exportDate: pm_utils.to_local_iso_string(new Date()),
            version: '1.0',
        }
        const encrypted = PatientList.encrypt_export(JSON.stringify(export_data))
        const blob = new Blob([encrypted], { type: 'text/plain' })
        const url = URL.createObjectURL(blob)
        const now = new Date()
        const date_str = now.toLocaleDateString('en-GB').replace(/\//g, '-')
        const time_str = now.toLocaleTimeString('en-GB').replace(/:/g, '-')
        const safe_name = (instance.name || 'list').replace(/\s+/g, '_').toLowerCase()

        const link = document.createElement('a')
        link.href = url
        link.download = `${safe_name}_${instance.patients.length}_patients_${date_str}_${time_str}.txt`
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        URL.revokeObjectURL(url)
    }

    static load_from_device(): Promise<PatientList> {
        return new Promise((resolve, reject) => {
            const input = document.createElement('input')
            input.type = 'file'
            input.accept = '.txt'
            input.oncancel = () => reject(new Error('File selection cancelled'))
            input.onchange = (e: Event) => {
                const file = (e.target as HTMLInputElement).files?.[0]
                if (!file) return reject(new Error('File selection cancelled'))
                const reader = new FileReader()
                reader.onload = (ev) => {
                    try {
                        const decrypted = PatientList.decrypt_export(String(ev.target?.result || ''))
                        const imported = JSON.parse(decrypted)
                        if (!imported.listData) throw new Error('Invalid backup file format')
                        const rebuilt = PatientList.from_json(imported.listData)
                        rebuilt.id = pm_utils.id()
                        resolve(rebuilt)
                    } catch (err) {
                        reject(err)
                    }
                }
                reader.onerror = err => reject(err)
                reader.readAsText(file)
            }
            input.click()
        })
    }

    static async save_to_cloud(list: PatientList | PatientListData): Promise<void> {
        const instance = list instanceof PatientList ? list : PatientList.from_json(list)
        const list_data = instance.to_wire_json()
        const timestamp = Math.round(Date.now()).toString()
        const export_data = {
            listData: list_data,
            exportDate: pm_utils.to_local_iso_string(new Date()),
            version: '1.0',
        }
        const encrypted = PatientList.encrypt_export(JSON.stringify(export_data))
        const manifest_item = {
            id: pm_utils.id(),
            name: instance.name || 'list',
            count: instance.patients.length,
        }
        await PmFirebaseVault.upload(`previewlist/${timestamp}`, manifest_item)
        await PmFirebaseVault.upload(`getlist/${manifest_item.id}`, encrypted)
    }

    static async load_from_cloud(list_id: string): Promise<PatientList> {
        const encrypted = await PmFirebaseVault.download(`getlist/${list_id}`)
        if (!encrypted) throw new Error('Cloud file not found or has expired.')
        const decrypted = PatientList.decrypt_export(encrypted)
        const imported = JSON.parse(decrypted)
        if (!imported.listData) throw new Error('Invalid cloud database structure')
        const rebuilt = PatientList.from_json(imported.listData)
        rebuilt.id = pm_utils.id()
        return rebuilt
    }
}

export class ClinicalNote {
    static TYPES = Object.freeze({
        SOAP: 'SOAP',
        SBAR: 'SBAR',
        ADIME: 'ADIME',
    })

    static CREATOR_TYPES = Object.freeze({
        DOCTOR: 'Doctor',
        NURSE: 'Nurse',
        PHARMACIST: 'Pharmacist',
        MIDWIFE: 'Midwife',
        NUTRITIONIST: 'Nutritionist',
        PARAMEDIC: 'Paramedic',
        PHYSIOTHERAPIST: 'Physiotherapist',
        UNKNOWN: 'Unknown',
    })

    id: string
    rec_id: string
    room_id: string
    room_name: string
    type: string
    content: ClinicalNoteContent
    creator: ClinicalNoteCreator
    timestamp: string
    verification: ClinicalNoteVerification | null

    constructor(init: Partial<Omit<ClinicalNoteData, 'content'>> & { content?: Partial<ClinicalNoteContent> } = {}) {
        this.id = init.id || ''
        this.rec_id = init.rec_id || ''
        this.room_id = init.room_id || ''
        this.room_name = init.room_name || 'Unknown Room'
        this.type = init.type || ClinicalNote.TYPES.SOAP
        this.content = {
            subjective: init.content?.subjective || '',
            objective: init.content?.objective || '',
            assessment: init.content?.assessment || '',
            planning: init.content?.planning || '',
            situation: init.content?.situation || '',
            background: init.content?.background || '',
            recommendation: init.content?.recommendation || '',
            diagnosis: init.content?.diagnosis || '',
            intervention: init.content?.intervention || '',
            monitoring: init.content?.monitoring || '',
            evaluation: init.content?.evaluation || '',
            instruction: init.content?.instruction || '',
        }
        this.creator = {
            id: init.creator?.id || '',
            name: init.creator?.name || 'Staff Member',
            type: init.creator?.type || ClinicalNote.CREATOR_TYPES.UNKNOWN,
        }
        this.timestamp = init.timestamp || ''
        this.verification = init.verification ? { ...init.verification } : null
    }

    to_data(): ClinicalNoteData {
        return {
            id: this.id,
            rec_id: this.rec_id,
            room_id: this.room_id,
            room_name: this.room_name,
            type: this.type,
            content: { ...this.content },
            creator: { ...this.creator },
            timestamp: this.timestamp,
            verification: this.verification ? { ...this.verification } : null,
        }
    }

    static NOTE_TYPE_CONFIGS: Record<string, { label: string; key: keyof ClinicalNoteContent }[]> = {
        [ClinicalNote.TYPES.SOAP]: [
            { label: 'Subjective (S)', key: 'subjective' },
            { label: 'Objective (O)', key: 'objective' },
            { label: 'Assessment (A)', key: 'assessment' },
            { label: 'Planning (P)', key: 'planning' },
            { label: 'Instruction (I)', key: 'instruction' },
        ],
        [ClinicalNote.TYPES.SBAR]: [
            { label: 'Situation (S)', key: 'situation' },
            { label: 'Background (B)', key: 'background' },
            { label: 'Assessment (A)', key: 'assessment' },
            { label: 'Recommendation (R)', key: 'recommendation' },
            { label: 'Instruction (I)', key: 'instruction' },
        ],
        [ClinicalNote.TYPES.ADIME]: [
            { label: 'Assessment (A)', key: 'assessment' },
            { label: 'Diagnosis (D)', key: 'diagnosis' },
            { label: 'Intervention (I)', key: 'intervention' },
            { label: 'Monitoring (M)', key: 'monitoring' },
            { label: 'Evaluation (E)', key: 'evaluation' },
            { label: 'Instruction (I)', key: 'instruction' },
        ],
    }

    static format_to_text(note: ClinicalNoteData, fallback: string = '-'): string {
        if (!note) return fallback
        const config = ClinicalNote.NOTE_TYPE_CONFIGS[note.type] || ClinicalNote.NOTE_TYPE_CONFIGS[ClinicalNote.TYPES.SOAP]
        const date_variants = pm_utils.format_date_variants(note.timestamp)
        const lines = [
            `[${note.type} Note by ${note.creator.name} (${note.creator.type})]`,
            `Date: ${date_variants.longtime}`,
        ]

        config.forEach(field => {
            const raw = note.content[field.key] || '-'
            const clean = pm_utils.decode_html_entities(raw)
                .replace(/<br\s*\/?>\s*/gi, '\n')
                .replace(/<\/?div[^>]*>/gi, '\n')
                .trim()
            lines.push(`${field.label}:\n${clean}`)
        })

        return lines.join('\n\n')
    }

    static clean_property_for_db(str: string): string {
        if (!str) return ''
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;')
            .replace(/\r?\n/g, '<br>')
    }
}
