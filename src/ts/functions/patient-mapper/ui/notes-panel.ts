import {
    ClinicalNoteContent,
    ClinicalNoteData,
    NoteDayFilter,
    NoteRoleFilter,
    SyncedUserData,
} from '../../../types/functions/patient-mapper'
import { create_element } from '../../../utils/dom'
import { PatientMapperApi } from '../api'
import { ClinicalNote, Patient } from '../clinical'
import { pm_utils } from '../utils'

export interface NotesPanelOptions {
    api: PatientMapperApi
    current_user: () => SyncedUserData | null
    default_role: () => NoteRoleFilter
    default_day: () => NoteDayFilter
    swal: any
}

export class NotesPanelUI {
    private root: HTMLElement
    private opts: NotesPanelOptions
    private current_patient: Patient | null = null
    private notes: ClinicalNoteData[] = []
    private role_filter: NoteRoleFilter = 'mine'
    private day_filter: NoteDayFilter = 'today'
    private abort_controller: AbortController | null = null

    private backdrop!: HTMLDivElement
    private title_el!: HTMLHeadingElement
    private subtitle_el!: HTMLParagraphElement
    private role_select!: HTMLSelectElement
    private day_select!: HTMLSelectElement
    private list_el!: HTMLDivElement
    private new_btn!: HTMLButtonElement

    constructor(host_container: HTMLElement, opts: NotesPanelOptions) {
        this.opts = opts
        this.root = host_container
        this.build_dom()
    }

    private build_dom(): void {
        const c = create_element

        this.title_el = c('h3', { classes: 'pm-notes-title', text: 'Clinical Notes (CPPT)' }) as HTMLHeadingElement
        this.subtitle_el = c('p', { classes: 'pm-notes-sub', text: '-' }) as HTMLParagraphElement

        const close_btn = c('button', {
            classes: 'pm-btn-icon',
            attrs: { type: 'button', title: 'Close' },
            text: '×',
        })
        close_btn.addEventListener('click', () => this.close())

        this.role_select = c('select', { classes: 'pm-select pm-select-sm' }, [
            c('option', { attrs: { value: 'all' }, text: 'All Roles' }),
            c('option', { attrs: { value: 'mine' }, text: 'My Notes' }),
            c('option', { attrs: { value: 'doctor' }, text: 'Doctors' }),
            c('option', { attrs: { value: 'nurse' }, text: 'Nurses' }),
        ]) as HTMLSelectElement
        this.role_select.addEventListener('change', () => {
            this.role_filter = this.role_select.value as NoteRoleFilter
            this.render_notes()
        })

        this.day_select = c('select', { classes: 'pm-select pm-select-sm' }, [
            c('option', { attrs: { value: 'all' }, text: 'All Days' }),
            c('option', { attrs: { value: 'today' }, text: 'Today' }),
            c('option', { attrs: { value: 'yesterday' }, text: 'Yesterday' }),
        ]) as HTMLSelectElement
        this.day_select.addEventListener('change', () => {
            this.day_filter = this.day_select.value as NoteDayFilter
            this.render_notes()
        })

        const refresh_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Refresh',
        })
        refresh_btn.addEventListener('click', () => this.load_notes())

        this.new_btn = c('button', {
            classes: 'pm-btn pm-btn-primary pm-btn-sm',
            attrs: { type: 'button' },
            text: '+ New SOAP',
        }) as HTMLButtonElement
        this.new_btn.addEventListener('click', () => this.open_editor_modal())

        this.list_el = c('div', { classes: 'pm-notes-list' }) as HTMLDivElement

        const drawer = c('div', { classes: 'pm-notes-drawer' }, [
            c('div', { classes: 'pm-notes-header' }, [
                c('div', {}, [this.title_el, this.subtitle_el]),
                close_btn,
            ]),
            c('div', { classes: 'pm-notes-toolbar' }, [
                c('div', { classes: 'pm-btn-group' }, [this.role_select, this.day_select]),
                c('div', { classes: 'pm-btn-group' }, [refresh_btn, this.new_btn]),
            ]),
            this.list_el,
        ])

        this.backdrop = c('div', { classes: 'pm-notes-backdrop pm-hidden' }, [drawer]) as HTMLDivElement
        this.backdrop.addEventListener('click', (e) => {
            if (e.target === this.backdrop) this.close()
        })

        this.root.appendChild(this.backdrop)
    }

    async open(patient: Patient): Promise<void> {
        this.current_patient = patient
        this.notes = []
        this.list_el.innerHTML = ''
        const user = this.opts.current_user()
        const pref_role = this.opts.default_role()
        this.role_filter = (pref_role === 'mine' && !user?.staff_id) ? 'all' : pref_role
        this.day_filter = this.opts.default_day()
        this.role_select.value = this.role_filter
        this.day_select.value = this.day_filter

        const ui = patient.get_ui_display_data()
        this.title_el.textContent = `${ui.name} (${ui.mrn})`
        this.subtitle_el.textContent = `Visit: ${ui.rec_id} • ${ui.dx}`

        this.backdrop.classList.remove('pm-hidden')
        await this.load_notes()
    }

    close(): void {
        if (this.abort_controller) {
            this.abort_controller.abort()
            this.abort_controller = null
        }
        this.backdrop.classList.add('pm-hidden')
        this.current_patient = null
        this.notes = []
        this.list_el.innerHTML = ''
    }

    async load_notes(): Promise<void> {
        if (!this.current_patient?.rec_id || !this.current_patient?.mrn) {
            this.notes = []
            this.list_el.innerHTML = '<div class="pm-error">Missing visit ID (rec_id) or MRN for this patient.</div>'
            return
        }
        if (this.abort_controller) this.abort_controller.abort()
        this.abort_controller = new AbortController()
        const target_rec_id = this.current_patient.rec_id

        this.list_el.innerHTML = '<div class="pm-empty">Loading CPPT notes...</div>'
        try {
            const fetched = await this.opts.api.fetch_notes(
                this.current_patient.mrn,
                target_rec_id,
                this.abort_controller.signal
            )
            if (this.current_patient?.rec_id !== target_rec_id) return
            this.notes = fetched
            this.render_notes()
        } catch (err: any) {
            if (err?.name === 'AbortError') return
            this.notes = []
            this.list_el.innerHTML = `<div class="pm-error">Failed to load notes: ${pm_utils.escape_html(err?.message || 'Unknown error')}</div>`
        }
    }

    private filter_notes(): ClinicalNoteData[] {
        const user = this.opts.current_user()
        const now = new Date()
        const today_str = pm_utils.to_local_iso_string(now).split('T')[0]
        const yest = new Date(now)
        yest.setDate(yest.getDate() - 1)
        const yest_str = pm_utils.to_local_iso_string(yest).split('T')[0]

        return this.notes.filter(note => {
            if (this.role_filter === 'mine') {
                if (!user?.staff_id || String(note.creator.id) !== String(user.staff_id)) return false
            } else if (this.role_filter === 'doctor') {
                if (note.creator.type !== ClinicalNote.CREATOR_TYPES.DOCTOR) return false
            } else if (this.role_filter === 'nurse') {
                if (note.creator.type !== ClinicalNote.CREATOR_TYPES.NURSE) return false
            }

            const note_date = note.timestamp.split('T')[0]
            if (this.day_filter === 'today' && note_date !== today_str) return false
            if (this.day_filter === 'yesterday' && note_date !== yest_str) return false

            return true
        })
    }

    private render_notes(): void {
        const filtered = this.filter_notes()
        this.list_el.innerHTML = ''

        if (filtered.length === 0) {
            if (this.notes.length > 0) {
                const wrap = create_element('div', { classes: 'pm-empty' }, [
                    create_element('div', { text: `0 of ${this.notes.length} note(s) match the current filter.` }),
                ])
                const show_all_btn = create_element('button', {
                    classes: 'pm-btn pm-btn-primary pm-btn-sm pm-mt-1',
                    attrs: { type: 'button' },
                    text: 'Show All Notes',
                })
                show_all_btn.addEventListener('click', () => {
                    this.role_filter = 'all'
                    this.day_filter = 'all'
                    this.role_select.value = 'all'
                    this.day_select.value = 'all'
                    this.render_notes()
                })
                wrap.appendChild(show_all_btn)
                this.list_el.appendChild(wrap)
            } else {
                this.list_el.innerHTML = '<div class="pm-empty">No clinical notes found for this visit.</div>'
            }
            return
        }

        const user = this.opts.current_user()

        filtered.forEach(note => {
            const is_mine = user?.staff_id && String(note.creator.id) === String(user.staff_id)
            const date_v = pm_utils.format_date_variants(note.timestamp)
            const config = ClinicalNote.NOTE_TYPE_CONFIGS[note.type] || ClinicalNote.NOTE_TYPE_CONFIGS[ClinicalNote.TYPES.SOAP]

            const fields_el = create_element('div', { classes: 'pm-note-fields' }, config.map(f => {
                const raw_val = note.content[f.key] || '-'
                const decoded = pm_utils.decode_html_entities(raw_val)
                    .replace(/<br\s*\/?>\s*/gi, '\n')
                    .replace(/<\/?div[^>]*>/gi, '\n')
                    .trim()
                return create_element('div', { classes: 'pm-note-field' }, [
                    create_element('div', { classes: 'pm-note-field-label', text: f.label }),
                    create_element('pre', { classes: 'pm-note-field-val', text: decoded }),
                ])
            }))

            const copy_btn = create_element('button', {
                classes: 'pm-btn pm-btn-secondary pm-btn-xs',
                attrs: { type: 'button' },
                text: 'Copy',
            })
            copy_btn.addEventListener('click', () => {
                pm_utils.copy_to_clipboard(ClinicalNote.format_to_text(note), copy_btn)
            })

            const action_btns: HTMLElement[] = [copy_btn]

            if (is_mine) {
                const edit_btn = create_element('button', {
                    classes: 'pm-btn pm-btn-secondary pm-btn-xs',
                    attrs: { type: 'button' },
                    text: 'Edit',
                })
                edit_btn.addEventListener('click', () => this.open_editor_modal(note))

                const del_btn = create_element('button', {
                    classes: 'pm-btn pm-btn-danger pm-btn-xs',
                    attrs: { type: 'button' },
                    text: 'Delete',
                })
                del_btn.addEventListener('click', () => this.handle_delete_note(note))

                action_btns.push(edit_btn, del_btn)
            }

            const card = create_element('div', { classes: `pm-note-card ${is_mine ? 'pm-note-mine' : ''}` }, [
                create_element('div', { classes: 'pm-note-card-header' }, [
                    create_element('div', {}, [
                        create_element('span', { classes: 'pm-badge pm-badge-blue', text: note.type }),
                        create_element('strong', { classes: 'pm-note-author', text: ` ${note.creator.name}` }),
                        create_element('div', { classes: 'pm-note-meta', text: `${date_v.longtime} • ${note.room_name}` }),
                    ]),
                    create_element('div', { classes: 'pm-btn-group' }, action_btns),
                ]),
                fields_el,
            ])

            this.list_el.appendChild(card)
        })
    }

    private async handle_delete_note(note: ClinicalNoteData): Promise<void> {
        const res = await this.opts.swal.fire({
            title: 'Delete Clinical Note?',
            text: 'This will archive the note in SIMGOS.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Delete',
        })
        if (!res.isConfirmed) return

        this.opts.swal.fire({
            title: 'Deleting note...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            showCloseButton: false,
            showConfirmButton: false,
            didOpen: () => this.opts.swal.showLoading(),
        })

        try {
            await this.opts.api.archive_note(note.id)
            await this.load_notes()
            this.opts.swal.fire({
                icon: 'success',
                title: 'Note deleted!',
                showCloseButton: false,
                showConfirmButton: false,
                timer: 1200,
                timerProgressBar: true,
            })
        } catch (err: any) {
            this.opts.swal.fire({
                icon: 'error',
                title: 'Delete Failed',
                text: err?.message || 'Failed to delete note',
                showConfirmButton: false,
                timer: 2500,
                timerProgressBar: true,
            })
        }
    }

    private async open_editor_modal(existing?: ClinicalNoteData): Promise<void> {
        const user = this.opts.current_user()
        if (!user?.staff_id) {
            this.opts.swal.fire('Not Authenticated', 'Please sync/login your SIMGOS user session first.', 'warning')
            return
        }
        if (!this.current_patient?.rec_id) return

        const is_edit = !!existing
        const decode = (v: string = '') => pm_utils.decode_html_entities(v).replace(/<br\s*\/?>/gi, '\n')
        const c = existing?.content

        const { value: form_values } = await this.opts.swal.fire({
            title: is_edit ? 'Edit SOAP Note' : 'New SOAP Note',
            html: `
                <div class="pm-swal-form">
                    <label>Subjective (S)</label>
                    <textarea id="pm-swal-s" rows="4">${pm_utils.escape_html(decode(c?.subjective))}</textarea>
                    <label>Objective (O)</label>
                    <textarea id="pm-swal-o" rows="4">${pm_utils.escape_html(decode(c?.objective))}</textarea>
                    <label>Assessment (A)</label>
                    <textarea id="pm-swal-a" rows="4">${pm_utils.escape_html(decode(c?.assessment))}</textarea>
                    <label>Planning (P)</label>
                    <textarea id="pm-swal-p" rows="4">${pm_utils.escape_html(decode(c?.planning))}</textarea>
                    <label>Instruction (I)</label>
                    <textarea id="pm-swal-i" rows="4">${pm_utils.escape_html(decode(c?.instruction))}</textarea>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: is_edit ? 'Save Changes' : 'Submit Note',
            preConfirm: () => {
                const get_val = (id: string) => (this.root.querySelector(`#${id}`) as HTMLTextAreaElement)?.value || ''
                return {
                    subjective: get_val('pm-swal-s'),
                    objective: get_val('pm-swal-o'),
                    assessment: get_val('pm-swal-a'),
                    planning: get_val('pm-swal-p'),
                    instruction: get_val('pm-swal-i'),
                }
            },
        })

        if (!form_values) return

        const now_ts = pm_utils.to_local_iso_string(new Date()).replace('T', ' ').slice(0, 19)

        this.opts.swal.fire({
            title: is_edit ? 'Saving changes...' : 'Submitting note...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            showCloseButton: false,
            showConfirmButton: false,
            didOpen: () => this.opts.swal.showLoading(),
        })

        try {
            if (is_edit && existing) {
                const updated: ClinicalNoteData = {
                    ...existing,
                    content: {
                        ...existing.content,
                        ...form_values,
                    },
                }
                await this.opts.api.amend_note(updated)
            } else {
                const new_note = new ClinicalNote({
                    rec_id: this.current_patient.rec_id,
                    type: ClinicalNote.TYPES.SOAP,
                    timestamp: now_ts,
                    creator: {
                        id: String(user.staff_id),
                        name: user.display_name,
                        type: ClinicalNote.CREATOR_TYPES.DOCTOR,
                    },
                    content: form_values as Partial<ClinicalNoteContent>,
                }).to_data()
                await this.opts.api.submit_note(new_note)
            }
            await this.load_notes()
            this.opts.swal.fire({
                icon: 'success',
                title: is_edit ? 'Note updated!' : 'Note submitted!',
                showCloseButton: false,
                showConfirmButton: false,
                timer: 1200,
                timerProgressBar: true,
            })
        } catch (err: any) {
            this.opts.swal.fire({
                icon: 'error',
                title: 'Save Failed',
                text: err?.message || 'Failed to save note',
                showConfirmButton: false,
                timer: 2500,
                timerProgressBar: true,
            })
        }
    }
}
