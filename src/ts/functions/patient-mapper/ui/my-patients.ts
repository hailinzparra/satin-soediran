import { MyPatientsViewMode } from '../../../types/functions/patient-mapper'
import { create_element } from '../../../utils/dom'
import { PatientMapperApi } from '../api'
import { Patient, PatientList } from '../clinical'
import { SoediranLookupHelper } from '../database'
import { pm_utils } from '../utils'

export interface MyPatientsCallbacks {
    on_save_lists: () => Promise<void>
    on_open_notes: (patient: Patient) => void
    on_rename_list: (list: PatientList) => Promise<void>
    on_delete_list: (list: PatientList) => Promise<void>
}

export class MyPatientsUI {
    private container: HTMLElement
    private list: PatientList
    private api: PatientMapperApi
    private view_mode: MyPatientsViewMode
    private callbacks: MyPatientsCallbacks
    private swal: any
    private filter_query = ''

    constructor(
        container: HTMLElement,
        list: PatientList,
        api: PatientMapperApi,
        view_mode: MyPatientsViewMode,
        swal: any,
        callbacks: MyPatientsCallbacks
    ) {
        this.container = container
        this.list = list
        this.api = api
        this.view_mode = view_mode
        this.swal = swal
        this.callbacks = callbacks
        this.render()
    }

    set_view_mode(mode: MyPatientsViewMode): void {
        this.view_mode = mode
        this.render()
    }

    render(): void {
        const c = create_element
        this.container.innerHTML = ''

        const search_input = c('input', {
            classes: 'pm-input pm-input-sm pm-search-inline',
            attrs: { type: 'text', placeholder: 'Filter by name, MRN, bed, dx...', value: this.filter_query },
        }) as HTMLInputElement
        search_input.addEventListener('input', () => {
            this.filter_query = search_input.value.trim().toLowerCase()
            this.render_groups(groups_container)
        })

        const refresh_all_btn = c('button', {
            classes: 'pm-btn pm-btn-primary pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Refresh Status',
        })
        refresh_all_btn.addEventListener('click', () => this.refresh_all_patients(refresh_all_btn))

        const export_file_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Export File',
        })
        export_file_btn.addEventListener('click', () => PatientList.save_to_device(this.list))

        const upload_cloud_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Upload Cloud',
        })
        upload_cloud_btn.addEventListener('click', () => this.upload_to_cloud(upload_cloud_btn))

        const rename_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Rename',
        })
        rename_btn.addEventListener('click', () => this.callbacks.on_rename_list(this.list))

        const delete_btn = c('button', {
            classes: 'pm-btn pm-btn-danger pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Delete',
        })
        delete_btn.addEventListener('click', () => this.callbacks.on_delete_list(this.list))

        const header = c('div', { classes: 'pm-list-header' }, [
            c('div', {}, [
                c('h3', { classes: 'pm-list-title', text: this.list.name }),
                c('div', {
                    classes: 'pm-list-meta',
                    text: `${this.list.patients.length} patients • Last updated: ${PatientList.get_last_updated_text(this.list)}`,
                }),
            ]),
            c('div', { classes: 'pm-btn-group' }, [
                refresh_all_btn,
                export_file_btn,
                upload_cloud_btn,
                rename_btn,
                delete_btn,
            ]),
        ])

        const toolbar = c('div', { classes: 'pm-list-toolbar' }, [search_input])
        const groups_container = c('div', { classes: 'pm-groups-wrap' }) as HTMLDivElement

        this.container.append(header, toolbar, groups_container)
        this.render_groups(groups_container)
    }

    private render_groups(groups_container: HTMLDivElement): void {
        const c = create_element
        groups_container.innerHTML = ''

        if (this.list.patients.length === 0) {
            groups_container.innerHTML = '<div class="pm-empty">No patients in this list yet. Search in "All Patients" to add some.</div>'
            return
        }

        const q = this.filter_query
        const room_ids = [...this.list.room_order]
        const unassigned = this.list.patients.filter(p => !p.room_id)
        if (unassigned.length > 0) room_ids.push('__unassigned__')

        let rendered_any = false

        room_ids.forEach(room_id => {
            const patient_ids = room_id === '__unassigned__'
                ? unassigned.map(p => p.id)
                : (this.list.patient_order_map[room_id] || [])

            const patients = patient_ids
                .map(id => this.list.get_patient(id))
                .filter((p): p is Patient => !!p)
                .filter(p => {
                    if (!q) return true
                    const ui = p.get_ui_display_data()
                    return (
                        ui.name.toLowerCase().includes(q) ||
                        ui.mrn.toLowerCase().includes(q) ||
                        ui.bed_name.toLowerCase().includes(q) ||
                        ui.dx.toLowerCase().includes(q)
                    )
                })

            if (patients.length === 0) return
            rendered_any = true

            const room_name = room_id === '__unassigned__'
                ? 'Unassigned Room'
                : SoediranLookupHelper.get_room_name(room_id)

            const cards = patients.map(patient => this.create_patient_card(patient, groups_container))

            const section = c('div', { classes: 'pm-room-section' }, [
                c('div', { classes: 'pm-room-header' }, [
                    c('span', { classes: 'pm-room-name', text: room_name }),
                    c('span', { classes: 'pm-badge pm-badge-slate', text: `${patients.length}` }),
                ]),
                c('div', { classes: `pm-cards-grid ${this.view_mode === 'compact' ? 'pm-compact' : ''}` }, cards),
            ])

            groups_container.appendChild(section)
        })

        if (!rendered_any) {
            groups_container.innerHTML = '<div class="pm-empty">No patients match your filter.</div>'
        }
    }

    private create_patient_card(patient: Patient, groups_container: HTMLDivElement): HTMLElement {
        const c = create_element
        const ui = patient.get_ui_display_data()
        const doc_name = SoediranLookupHelper.get_doctor_name(patient.doc_id)
        const is_discharged = ui.status === Patient.STATUS.DISCHARGED

        const copy_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-xs',
            attrs: { type: 'button', title: 'Copy summary' },
            text: 'Copy',
        })
        copy_btn.addEventListener('click', (e) => {
            e.stopPropagation()
            pm_utils.copy_to_clipboard(patient.to_clipboard_string(), copy_btn)
        })

        const notes_btn = c('button', {
            classes: 'pm-btn pm-btn-primary pm-btn-xs',
            attrs: { type: 'button', title: 'View CPPT Notes' },
            text: 'CPPT',
        })
        notes_btn.addEventListener('click', (e) => {
            e.stopPropagation()
            this.callbacks.on_open_notes(patient)
        })

        const refresh_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-xs',
            attrs: { type: 'button', title: 'Refresh status' },
            text: '↻',
        })
        refresh_btn.addEventListener('click', async (e) => {
            e.stopPropagation()
            await this.refresh_single_patient(patient, refresh_btn)
            this.render_groups(groups_container)
        })

        const remove_btn = c('button', {
            classes: 'pm-btn pm-btn-danger pm-btn-xs',
            attrs: { type: 'button', title: 'Remove from list' },
            text: '×',
        })
        remove_btn.addEventListener('click', async (e) => {
            e.stopPropagation()

            const result = await this.swal.fire({
                title: 'Remove patient?',
                text: `Remove "${ui.name}" from "${this.list.name}"?`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Remove',
                cancelButtonText: 'Cancel',
                confirmButtonColor: '#dc2626',
            })

            if (!result.isConfirmed) return

            this.list.remove_patient(patient.id)
            await this.callbacks.on_save_lists()
            this.render()
        })

        return c('div', { classes: `pm-patient-card ${is_discharged ? 'pm-discharged' : ''}` }, [
            c('div', { classes: 'pm-card-top' }, [
                c('div', { classes: 'pm-card-identity' }, [
                    c('span', { classes: 'pm-bed-badge', text: ui.bed_name }),
                    c('span', { classes: 'pm-patient-name', text: ui.name }),
                    c('span', { classes: 'pm-badge pm-badge-slate', text: `${ui.gender} • ${ui.age}` }),
                ]),
                c('div', { classes: 'pm-btn-group' }, [copy_btn, notes_btn, refresh_btn, remove_btn]),
            ]),
            c('div', { classes: 'pm-card-meta' }, [
                c('span', { text: `MRN: ${ui.mrn}` }),
                c('span', { text: `DPJP: ${doc_name}` }),
                c('span', {
                    classes: `pm-badge ${is_discharged ? 'pm-badge-amber' : ui.los.is_fresh ? 'pm-badge-green' : 'pm-badge-blue'}`,
                    text: is_discharged ? `Discharged (${ui.los.text})` : `${ui.los.text}`,
                }),
            ]),
            this.view_mode === 'full'
                ? c('div', { classes: 'pm-card-dx', text: `Dx: ${ui.dx}` })
                : null,
        ])
    }

    private async refresh_single_patient(patient: Patient, btn?: HTMLElement): Promise<void> {
        if (!patient.mrn || !patient.rec_id) return
        const orig = btn?.textContent || ''
        if (btn) btn.textContent = '...'
        try {
            const status = await this.api.fetch_patient_status(patient.mrn, patient.rec_id)
            patient.update({
                dx: status.dx ?? patient.dx,
                bed_name: status.bed_name ?? patient.bed_name,
                doc_id: status.doc_id ?? patient.doc_id,
                adm_date: status.adm_date ?? patient.adm_date,
                dis_date: status.dis_date ?? patient.dis_date,
            })
            await this.callbacks.on_save_lists()
        } catch (err: any) {
            this.swal.fire('Refresh Failed', err?.message || 'Unable to refresh patient status', 'error')
        } finally {
            if (btn) btn.textContent = orig
        }
    }

    private async refresh_all_patients(btn: HTMLButtonElement): Promise<void> {
        const active = this.list.patients.filter(p => !p.dis_date && p.mrn && p.rec_id)
        if (active.length === 0) {
            this.swal.fire('Nothing to Refresh', 'All patients are already discharged or missing MRN/Visit ID.', 'info')
            return
        }
        btn.disabled = true
        let count = 0
        for (const p of active) {
            count++
            btn.textContent = `Refreshing ${count}/${active.length}...`
            try {
                const status = await this.api.fetch_patient_status(p.mrn!, p.rec_id!)
                p.update({
                    dx: status.dx ?? p.dx,
                    bed_name: status.bed_name ?? p.bed_name,
                    doc_id: status.doc_id ?? p.doc_id,
                    adm_date: status.adm_date ?? p.adm_date,
                    dis_date: status.dis_date ?? p.dis_date,
                })
            } catch {
                // continue remaining
            }
            await pm_utils.sleep(150)
        }
        await this.callbacks.on_save_lists()
        btn.disabled = false
        btn.textContent = 'Refresh Status'
        this.render()
    }

    private async upload_to_cloud(btn: HTMLButtonElement): Promise<void> {
        const orig = btn.textContent || 'Upload Cloud'
        btn.disabled = true
        btn.textContent = 'Uploading...'
        this.swal.fire({
            title: 'Uploading to cloud...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            showCloseButton: false,
            showConfirmButton: false,
            didOpen: () => this.swal.showLoading(),
        })
        try {
            await PatientList.save_to_cloud(this.list)
            this.swal.fire({
                icon: 'success',
                title: `Uploaded "${this.list.name}"`,
                showCloseButton: false,
                showConfirmButton: false,
                timer: 1200,
                timerProgressBar: true,
            })
        } catch (err: any) {
            this.swal.fire({
                icon: 'error',
                title: 'Upload Failed',
                text: err?.message || 'Failed to upload to cloud.',
                showConfirmButton: false,
                timer: 2500,
                timerProgressBar: true,
            })
        } finally {
            btn.disabled = false
            btn.textContent = orig
        }
    }
}
