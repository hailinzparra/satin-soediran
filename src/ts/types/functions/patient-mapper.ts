export type NoteRoleFilter = 'all' | 'mine' | 'doctor' | 'nurse'
export type NoteDayFilter = 'all' | 'today' | 'yesterday'
export type MyPatientsViewMode = 'full' | 'compact'

export interface PatientData {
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
}

export interface PatientListData {
    id: string
    name: string
    patients: PatientData[]
    room_order: string[]
    patient_order_map: Record<string, string[]>
}

export interface PatientMapperListsData {
    lists: PatientListData[]
}

export interface PatientMapperSettingsData {
    dev_mode: boolean
    is_sidebar_collapsed: boolean
    is_accordion_open: boolean
    note_default_role: NoteRoleFilter
    note_default_day: NoteDayFilter
    my_patients_view_mode: MyPatientsViewMode
    active_domain: string
}

export interface DatabaseItem {
    id: string
    name: string
}

export interface TemplateItem {
    id: string
    name: string
    docs: string[]
    rooms: string[]
    ward_type: string
}

export interface WardOptionItem {
    value: string
    text: string
}

export interface SoediranPatientMapperDatabase {
    doctor_database: DatabaseItem[]
    room_database: DatabaseItem[]
    templates: TemplateItem[]
    ward_options: WardOptionItem[]
}

export interface SyncedUserData {
    username: string
    display_name: string
    user_id: string | number
    staff_id: string | number | null
}

export interface ClinicalNoteContent {
    subjective: string
    objective: string
    assessment: string
    planning: string
    situation: string
    background: string
    recommendation: string
    diagnosis: string
    intervention: string
    monitoring: string
    evaluation: string
    instruction: string
}

export interface ClinicalNoteCreator {
    id: string
    name: string
    type: string
}

export interface ClinicalNoteVerification {
    is_verified: boolean
    id: string
    verificator_name: string
    timestamp: string
}

export interface ClinicalNoteData {
    id: string
    rec_id: string
    room_id: string
    room_name: string
    type: string
    content: ClinicalNoteContent
    creator: ClinicalNoteCreator
    timestamp: string
    verification: ClinicalNoteVerification | null
}

export interface PatientStatusResult {
    dx: string | null
    bed_name: string | null
    doc_id: string | null
    adm_date: string | null
    dis_date: string | null
    is_still_active: boolean
}

export interface FetchQueryItem {
    doc: string | null
    room: string | null
    ward: string | null
}

export interface FetchSearchPayload {
    mrn: string
    name: string
    ward_type: string
    date_filter_enabled: boolean
    date_range: {
        start: string
        end: string
    }
    status: string
    limit: string
}

export interface FetchProgressEvent {
    index: number
    status: 'success' | 'error'
    data?: PatientData[]
    error?: string
}

export const DEFAULT_PATIENT_MAPPER_LISTS: PatientMapperListsData = {
    lists: [],
}

export const DEFAULT_PATIENT_MAPPER_SETTINGS: PatientMapperSettingsData = {
    dev_mode: false,
    is_sidebar_collapsed: false,
    is_accordion_open: true,
    note_default_role: 'mine',
    note_default_day: 'today',
    my_patients_view_mode: 'full',
    active_domain: '',
}
