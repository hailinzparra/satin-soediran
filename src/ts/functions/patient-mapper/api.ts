import { SatinEngine } from '../../engine/base'
import { BaseApiRequestOptions } from '../../types/api/base'
import {
    ClinicalNoteContent,
    ClinicalNoteData,
    FetchProgressEvent,
    FetchQueryItem,
    FetchSearchPayload,
    PatientData,
    PatientStatusResult,
    SyncedUserData,
} from '../../types/functions/patient-mapper'
import { RequestPayloadBuilder } from '../../utils/api'
import { Log } from '../../utils/logger'
import { ClinicalNote, Patient } from './clinical'
import { pm_utils } from './utils'

export const PM_API_PATHS = {
    IS_AUTHENTICATE: 'authentication/isAuthenticate',
    TENAGA_MEDIS: 'general/tenagamedis',
    KUNJUNGAN: 'pendaftaran/kunjungan',
    CPPT: 'medicalrecord/cppt',
} as const

export class PatientMapperApi {
    constructor(private engine: SatinEngine) { }

    async ensure_session(): Promise<void> {
        const current = this.engine.get_session()
        if (!current?.auth_token) {
            const fresh = await this.engine.api.active_driver.get_session()
            if (fresh) {
                await this.engine.get_session_driver().update(fresh, true)
            }
        }
    }

    get_domain(): string {
        const saved = this.engine.drivers.satin_pm_settings?.data?.active_domain
        return saved || this.engine.api.get_origin_domain()
    }

    async sync_user_data(): Promise<SyncedUserData> {
        await this.ensure_session()
        const domain = this.get_domain()

        const auth_options: BaseApiRequestOptions = {
            base_path: PM_API_PATHS.IS_AUTHENTICATE,
            payload: new RequestPayloadBuilder({}, true),
            domain,
        }
        const auth_res = await this.engine.api.api_request<any>(auth_options)
        if (!auth_res.success || !auth_res.data) {
            throw new Error(auth_res.error?.message || 'Not Authenticated')
        }

        const raw_user = auth_res.data
        let staff: any = null

        try {
            const staff_options: BaseApiRequestOptions = {
                base_path: PM_API_PATHS.TENAGA_MEDIS,
                payload: new RequestPayloadBuilder({
                    JENIS: raw_user.JNS,
                    NIP: raw_user.NIP,
                    page: 1,
                    start: 0,
                    limit: 25,
                }, true),
                domain,
            }
            const staff_res = await this.engine.api.api_request<any[]>(staff_options)
            if (staff_res.success && Array.isArray(staff_res.data) && staff_res.data.length > 0) {
                staff = staff_res.data[0]
            }
        } catch (err) {
            Log.warn('Failed to fetch staff by NIP:', err)
        }

        return {
            username: raw_user.LGN,
            display_name: staff?.NAMA || raw_user.NAME,
            user_id: raw_user.ID,
            staff_id: staff?.ID || null,
        }
    }

    get_ward_type_list(ward_type: string): (string | null)[] {
        switch (ward_type) {
            case 'er': return ['2']
            case 'in': return ['3']
            case 'out': return ['1']
            case 'erin': return ['2', '3']
            case 'erout': return ['2', '1']
            case 'inout': return ['3', '1']
            default: return [null]
        }
    }

    build_query_list(doc_groups: string[][] = [], room_groups: string[][] = []): FetchQueryItem[] {
        const query_list: FetchQueryItem[] = []
        const max_groups = Math.max(doc_groups.length, room_groups.length)
        for (let i = 0; i < max_groups; i++) {
            const current_doc_group: (string | null)[] = doc_groups[i]?.length ? doc_groups[i] : [null]
            const current_room_group: (string | null)[] = room_groups[i]?.length ? room_groups[i] : [null]
            current_doc_group.forEach(d => {
                current_room_group.forEach(r => {
                    query_list.push({ doc: d, room: r, ward: null })
                })
            })
        }
        return query_list
    }

    build_final_query_list(
        doc_groups: string[][],
        room_groups: string[][],
        ward_type: string
    ): FetchQueryItem[] {
        const base_list = this.build_query_list(doc_groups, room_groups)
        const ward_list = this.get_ward_type_list(ward_type)
        return ward_list.flatMap(ward =>
            base_list.map(query => ({
                ...query,
                ward,
            }))
        )
    }

    create_patient_from_api_item(item: any, hid: number = 0): PatientData {
        const a = item?.REFERENSI
        const b = a?.PENDAFTARAN
        const c = b?.REFERENSI?.PASIEN
        const d = b?.DIAGNOSAMASUK?.REFERENSI?.DIAGNOSA
        const g = c?.JENIS_KELAMIN == '2'
            ? Patient.FEMALE
            : c?.JENIS_KELAMIN == '1' ? Patient.MALE : null
        const v = pm_utils.get_valid_value

        const raw_queue = v(b?.TUJUAN?.REFERENSI?.ANTRIAN?.NOMOR, null)
        const queue_num = (raw_queue !== null && !isNaN(Number(raw_queue)) && raw_queue !== '')
            ? pm_utils.format_leading_zeros(raw_queue)
            : raw_queue

        return new Patient({
            hid,
            rec_id: v(item?.NOMOR, null),
            mrn: v(c?.NORM, null),
            name: v(c?.NAMA, null),
            dob: v(c?.TANGGAL_LAHIR, null),
            gender: v(g, null),
            dx: d ? `${v(d.CODE, '??')} - ${v(d.STR, '??')}` : null,
            room_id: v(item?.RUANGAN, null),
            bed_name: v(a?.RUANG_KAMAR_TIDUR?.TEMPAT_TIDUR, null) || queue_num,
            doc_id: v(a?.DPJP?.ID, null),
            adm_date: v(item?.MASUK, null),
            dis_date: v(item?.KELUAR, null),
        }).to_json()
    }

    async handle_fetch(
        payload: FetchSearchPayload,
        doc_groups: string[][],
        room_groups: string[][],
        on_progress?: (ev: FetchProgressEvent) => void
    ): Promise<PatientData[]> {
        await this.ensure_session()
        const domain = this.get_domain()
        const results: PatientData[] = []
        const query_list = this.build_final_query_list(doc_groups, room_groups, payload.ward_type)
        const v = pm_utils.get_valid_value

        const payload_builder = new RequestPayloadBuilder({
            STATUS: v(payload.status, '1'),
            REFERENSI: {
                Ruangan: { COLUMNS: ['DESKRIPSI', 'JENIS_KUNJUNGAN'], REFERENSI: { Referensi: true } },
                Pendaftaran: true,
                Referensi: true,
                RuangKamarTidur: true,
                DPJP: true,
                Mutasi: true,
            },
            RUANGAN: null as string | null,
            JENIS_KUNJUNGAN: null as string | null,
            DPJP: null as string | null,
            NORM: v(payload.mrn, null),
            NAMA: v(payload.name, null),
            sort: [{ property: 'MASUK', direction: 'ASC' }],
            MASUK: payload.date_filter_enabled && payload.date_range?.start ? payload.date_range.start.split('T')[0] : null,
            AKHIR: payload.date_filter_enabled && payload.date_range?.end ? payload.date_range.end.split('T')[0] : null,
            page: '1',
            start: '0',
            limit: v(payload.limit, '25'),
        }, true)

        for (let i = 0; i < query_list.length; i++) {
            const q = query_list[i]
            payload_builder.reset()
            payload_builder.update({
                DPJP: q.doc,
                RUANGAN: q.room,
                JENIS_KUNJUNGAN: q.ward,
            })

            const options: BaseApiRequestOptions = {
                base_path: PM_API_PATHS.KUNJUNGAN,
                payload: payload_builder,
                domain,
            }

            try {
                const res = await this.engine.api.api_request<any[]>(options)
                if (!res.success) {
                    const msg = res.error?.message || 'Fetch failed'
                    if (msg === 'Kunjungan tidak ditemukan') {
                        on_progress?.({ index: i, status: 'success', data: [] })
                    } else {
                        on_progress?.({ index: i, status: 'error', error: msg })
                    }
                } else {
                    const data = res.data || []
                    const new_patients = data.map(item => this.create_patient_from_api_item(item, 0))
                    results.push(...new_patients)
                    on_progress?.({ index: i, status: 'success', data: new_patients })
                }
            } catch (err: any) {
                Log.warn(`Search ${i + 1} failed:`, err?.message)
                if (err?.message === 'Kunjungan tidak ditemukan') {
                    on_progress?.({ index: i, status: 'success', data: [] })
                } else {
                    on_progress?.({ index: i, status: 'error', error: err?.message || 'Request failed' })
                }
            }

            if (i < query_list.length - 1) {
                await pm_utils.sleep(pm_utils.random_range(200, 500))
            }
        }

        return results
    }

    async fetch_patient_status(mrn: string, rec_id: string): Promise<PatientStatusResult> {
        await this.ensure_session()
        const options: BaseApiRequestOptions = {
            base_path: PM_API_PATHS.KUNJUNGAN,
            payload: new RequestPayloadBuilder({
                NORM: mrn,
                STATUS: [1, 2],
                start: 0,
                limit: 10,
                page: 1,
            }, true),
            domain: this.get_domain(),
        }

        const res = await this.engine.api.api_request<any[]>(options)
        if (res.success && Array.isArray(res.data) && res.data.length > 0) {
            const my_visit = res.data.find(item => item.NOMOR === rec_id)
            if (my_visit) {
                const a = my_visit.REFERENSI
                const v = pm_utils.get_valid_value
                const raw_queue = v(a?.PENDAFTARAN?.TUJUAN?.REFERENSI?.ANTRIAN?.NOMOR, null)
                const queue_num = (raw_queue !== null && !isNaN(Number(raw_queue)) && raw_queue !== '')
                    ? pm_utils.format_leading_zeros(raw_queue)
                    : raw_queue
                const raw_dx = a?.PENDAFTARAN?.REFERENSI?.DIAGNOSAUTAMA?.DIAGNOSA
                    ? v(a.PENDAFTARAN.REFERENSI.DIAGNOSAUTAMA.DIAGNOSA, null)
                    : null
                const icd_dx = my_visit.DIAGNOSAMASUK?.REFERENSI?.DIAGNOSA
                    ? `${v(my_visit.DIAGNOSAMASUK.REFERENSI.DIAGNOSA.CODE, '??')} - ${v(my_visit.DIAGNOSAMASUK.REFERENSI.DIAGNOSA.STR, '??')}`
                    : null

                return {
                    dx: raw_dx || icd_dx || null,
                    bed_name: v(a?.RUANG_KAMAR_TIDUR?.TEMPAT_TIDUR, null) || queue_num,
                    doc_id: v(a?.DPJP?.ID, null),
                    adm_date: v(my_visit.MASUK, null),
                    dis_date: v(my_visit.KELUAR, null),
                    is_still_active: !my_visit.KELUAR,
                }
            }

            return {
                dx: null,
                bed_name: null,
                doc_id: null,
                adm_date: null,
                dis_date: pm_utils.get_valid_value(res.data[0].KELUAR, new Date().toISOString()),
                is_still_active: false,
            }
        }

        return {
            dx: null,
            bed_name: null,
            doc_id: null,
            adm_date: null,
            dis_date: null,
            is_still_active: true,
        }
    }

    private extract_content_by_note_type(type: string, raw: any): Partial<ClinicalNoteContent> {
        switch (type) {
            case ClinicalNote.TYPES.SBAR:
                return {
                    situation: raw.SUBYEKTIF || '',
                    background: raw.OBYEKTIF || '',
                    assessment: raw.ASSESMENT || '',
                    recommendation: raw.PLANNING || '',
                    instruction: raw.INSTRUKSI || '',
                }
            case ClinicalNote.TYPES.ADIME:
                return {
                    assessment: raw.SUBYEKTIF || '',
                    diagnosis: raw.OBYEKTIF || '',
                    intervention: raw.ASSESMENT || '',
                    monitoring: raw.PLANNING || '',
                    evaluation: '',
                    instruction: raw.INSTRUKSI || '',
                }
            default:
                return {
                    subjective: raw.SUBYEKTIF || '',
                    objective: raw.OBYEKTIF || '',
                    assessment: raw.ASSESMENT || '',
                    planning: raw.PLANNING || '',
                    instruction: raw.INSTRUKSI || '',
                }
        }
    }

    private prepare_payload_from_note_type(type: string, content: Partial<ClinicalNoteContent> = {}) {
        switch (type) {
            case ClinicalNote.TYPES.SBAR:
                return {
                    subyektif: content.situation || '',
                    obyektif: content.background || '',
                    assesment: content.assessment || '',
                    planning: content.recommendation || '',
                }
            case ClinicalNote.TYPES.ADIME:
                return {
                    subyektif: content.assessment || '',
                    obyektif: content.diagnosis || '',
                    assesment: content.intervention || '',
                    planning: [content.monitoring, content.evaluation].filter(Boolean).join('\n\n'),
                }
            default:
                return {
                    subyektif: content.subjective || '',
                    obyektif: content.objective || '',
                    assesment: content.assessment || '',
                    planning: content.planning || '',
                }
        }
    }

    private parse_raw_note(raw: any): ClinicalNoteData | null {
        if (!raw) return null

        const creator_type_map: Record<string, string> = {
            '1': ClinicalNote.CREATOR_TYPES.DOCTOR,
            '3': ClinicalNote.CREATOR_TYPES.NURSE,
            '4': ClinicalNote.CREATOR_TYPES.PHARMACIST,
            '5': ClinicalNote.CREATOR_TYPES.MIDWIFE,
            '8': ClinicalNote.CREATOR_TYPES.NUTRITIONIST,
        }

        const creator_type = creator_type_map[String(raw.JENIS)] || ClinicalNote.CREATOR_TYPES.UNKNOWN
        const is_adime = Number(raw.ADIME) > 0 || creator_type === ClinicalNote.CREATOR_TYPES.NUTRITIONIST
        const is_sbar = Number(raw.STATUS_SBAR) > 0
        const type = is_adime
            ? ClinicalNote.TYPES.ADIME
            : (is_sbar ? ClinicalNote.TYPES.SBAR : ClinicalNote.TYPES.SOAP)

        const staff = raw.REFERENSI?.TENAGA_MEDIS
        const staff_name = `${staff?.GELAR_DEPAN ? `${staff.GELAR_DEPAN} ` : ''}${staff?.NAMA || ''}${staff?.GELAR_BELAKANG ? `, ${staff.GELAR_BELAKANG}` : ''}`

        return new ClinicalNote({
            id: String(raw.ID || ''),
            rec_id: String(raw.KUNJUNGAN || ''),
            room_id: raw.REFERENSI?.KUNJUNGAN?.RUANGAN || '',
            room_name: raw.REFERENSI?.KUNJUNGAN?.REFERENSI?.RUANGAN?.DESKRIPSI || 'Unknown Room',
            type,
            content: this.extract_content_by_note_type(type, raw),
            creator: {
                id: String(raw.TENAGA_MEDIS || ''),
                name: pm_utils.format_name_with_title(staff_name) || 'Staff Member',
                type: creator_type,
            },
            timestamp: pm_utils.to_local_iso_string(new Date(raw.TANGGAL)),
            verification: Number(raw.VERIFIKASI) > 0 ? {
                is_verified: raw.REFERENSI?.VERIFIKASI?.STATUS === '1',
                id: String(raw.VERIFIKASI),
                verificator_name: (() => {
                    const n = raw.REFERENSI?.VERIFIKASI?.REFERENSI?.PENGGUNA
                    if (!n) return ''
                    const a = n.GELAR_DEPAN ? `${n.GELAR_DEPAN} ` : ''
                    const b = n.NAMA || ''
                    const c = n.GELAR_BELAKANG ? `, ${n.GELAR_BELAKANG}` : ''
                    return `${a}${b}${c}`.trim()
                })(),
                timestamp: raw.REFERENSI?.VERIFIKASI?.TANGGAL
                    ? pm_utils.to_local_iso_string(new Date(raw.REFERENSI.VERIFIKASI.TANGGAL))
                    : '',
            } : null,
        }).to_data()
    }

    async fetch_notes(_mrn: string, rec_id: string, signal?: AbortSignal): Promise<ClinicalNoteData[]> {
        await this.ensure_session()
        const options: BaseApiRequestOptions = {
            base_path: PM_API_PATHS.CPPT,
            payload: new RequestPayloadBuilder({
                KUNJUNGAN: rec_id,
                STATUS: 1,
                page: 1,
                start: 0,
                limit: 25,
            }, false),
            domain: this.get_domain(),
        }

        const res = await this.engine.api.api_request<any[]>(options, { signal })
        const raw_list = res.data || []
        return raw_list.map(raw => this.parse_raw_note(raw)).filter((n): n is ClinicalNoteData => n !== null)
    }

    async submit_note(note: ClinicalNoteData): Promise<ClinicalNoteData | null> {
        await this.ensure_session()
        const cycling_num = (Math.floor(Date.now() / 1000) % 100) + 1
        const model_id = `rekammedis.cppt.Model-${cycling_num}`
        const timestamp = note.timestamp || ''
        const time_value = timestamp.split(' ')[1] || '00:00:00'
        const fields = this.prepare_payload_from_note_type(note.type, note.content)

        const body = {
            STATUS: 1,
            JENIS: note.creator.type === ClinicalNote.CREATOR_TYPES.DOCTOR ? 1 : 3,
            SUBYEKTIF: ClinicalNote.clean_property_for_db(fields.subyektif),
            OBYEKTIF: ClinicalNote.clean_property_for_db(fields.obyektif),
            ASSESMENT: ClinicalNote.clean_property_for_db(fields.assesment),
            PLANNING: ClinicalNote.clean_property_for_db(fields.planning),
            INSTRUKSI: ClinicalNote.clean_property_for_db(note.content.instruction || ''),
            KUNJUNGAN: note.rec_id,
            TANGGAL: timestamp,
            WAKTU: time_value,
            ID: model_id,
            TENAGA_MEDIS: parseInt(note.creator.id, 10),
            TULIS: '',
            RENCANA_PULANG: 0,
            STATUS_TBAK_SBAR: 0,
            STATUS_TBAK: 0,
            STATUS_SBAR: note.type === ClinicalNote.TYPES.SBAR ? 1 : 0,
            BACA: 0,
            KONFIRMASI: 0,
            TANGGAL_RENCANA_PULANG: null,
            SUB_DEVISI: 0,
            DOKTER_TBAK_OR_SBAR: null,
            OLEH: 0,
            SELESAI_RAWAT_BERSAMA: '0',
        }

        const options: BaseApiRequestOptions = {
            base_path: PM_API_PATHS.CPPT,
            payload: new RequestPayloadBuilder({}, false),
            domain: this.get_domain(),
        }

        const res = await this.engine.api.api_request<any>(options, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })

        const raw_note = res.data ? (Array.isArray(res.data) ? res.data[0] : res.data) : res.result
        return this.parse_raw_note(raw_note)
    }

    async amend_note(note: ClinicalNoteData): Promise<ClinicalNoteData | null> {
        await this.ensure_session()
        const fields = this.prepare_payload_from_note_type(note.type, note.content)

        const body = {
            ID: parseInt(note.id, 10),
            SUBYEKTIF: ClinicalNote.clean_property_for_db(fields.subyektif),
            OBYEKTIF: ClinicalNote.clean_property_for_db(fields.obyektif),
            ASSESMENT: ClinicalNote.clean_property_for_db(fields.assesment),
            PLANNING: ClinicalNote.clean_property_for_db(fields.planning),
            INSTRUKSI: ClinicalNote.clean_property_for_db(note.content.instruction || ''),
            TANGGAL: note.timestamp || '',
            STATUS_SBAR: note.type === ClinicalNote.TYPES.SBAR ? 1 : 0,
            DOKTER_TBAK_OR_SBAR: null,
            SELESAI_RAWAT_BERSAMA: '0',
        }

        const options: BaseApiRequestOptions = {
            base_path: `${PM_API_PATHS.CPPT}/${note.id}`,
            payload: new RequestPayloadBuilder({}, false),
            domain: this.get_domain(),
        }

        const res = await this.engine.api.api_request<any>(options, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })

        const raw_note = res.data ? (Array.isArray(res.data) ? res.data[0] : res.data) : res.result
        return this.parse_raw_note(raw_note)
    }

    async archive_note(id: string | number): Promise<void> {
        await this.ensure_session()
        const options: BaseApiRequestOptions = {
            base_path: `${PM_API_PATHS.CPPT}/${id}`,
            payload: new RequestPayloadBuilder({}, false),
            domain: this.get_domain(),
        }

        await this.engine.api.api_request(options, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ STATUS: 0, ID: parseInt(String(id), 10) }),
        })
    }
}
