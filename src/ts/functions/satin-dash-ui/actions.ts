import { SatinDashUIVisit, SatinDashUIWorkspace } from '../../types/functions/satin-dash-ui'
import { ModalInstance, ModalUI } from '../../ui/modal'
import { RequestPayloadBuilder } from '../../utils/api'
import { create_element } from '../../utils/dom'
import { format_medical_name, get_fuzzy_time_yll } from '../../utils/formatter'
import { Log } from '../../utils/logger'
import { copy_text } from '../../utils/misc'
import { SatinDashUIFunction } from './parent'
import { get_age_metrics, get_patient_prefix } from './ui'
import { PxFisikItem, PxUmumItem } from './ui/results'

export interface AnamnesisItem {
    id: string
    date: string
    desc: string
}

export interface AssessmentItem {
    id: string
    date: string
    desc: string
}

export interface PlanningItem {
    id: string
    date: string
    desc: string
}

interface PatientExamCacheItem {
    timestamp: number
    anamnesis: AnamnesisItem[]
    px_umum: PxUmumItem[]
    px_fisik: PxFisikItem[]
    assessment: AssessmentItem[]
    planning: PlanningItem[]
}

interface SectionToggles {
    s: boolean
    o_umum: boolean
    o_fisik: boolean
    a: boolean
    p: boolean
    // Closing attachments
    klinis: boolean
    ekg: boolean
    lab: boolean
    radio: boolean
}

// ================= HELPER FUNCTIONS =================

function format_num_val(val: any): string {
    if (val === null || val === undefined || val === '') return ''
    const num = Number(val)
    return isNaN(num) ? String(val) : String(num)
}

function format_temp_val(val: any): string {
    if (val === null || val === undefined || val === '') return ''
    const num = Number(val)
    if (isNaN(num)) return String(val)
    return String(Number(num.toFixed(2)))
}

function strip_html(str: string): string {
    if (!str) return ''

    let processed = str
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(div|p|li|tr|h[1-6])>/gi, '\n')
        .replace(/<span[^>]*style="[^"]*white-space:\s*pre[^"]*"[^>]*>\s*<\/span>/gi, '\t')

    const tmp = document.createElement('div')
    tmp.innerHTML = processed
    const text = tmp.textContent || tmp.innerText || ''

    return text
        .split('\n')
        .map((line) => line.trim())
        .filter((line, index, arr) => {
            if (line === '') {
                return index > 0 && index < arr.length - 1 && arr[index - 1] !== ''
            }
            return true
        })
        .join('\n')
        .trim()
}

// ================= CONTROLLER CLASS =================

export class ActionsModalController {
    private parent: SatinDashUIFunction
    private ws: SatinDashUIWorkspace
    public container_el: HTMLElement
    public btn_el: HTMLButtonElement

    // Dynamic UI references for Konsul Pasien
    private konsul_title_el!: HTMLElement
    private select_el!: HTMLSelectElement
    private load_btn!: HTMLButtonElement
    private toggle_container_el!: HTMLElement
    private last_updated_el!: HTMLElement
    private output_textarea!: HTMLTextAreaElement

    // Dynamic UI references for Summary Accordion
    private summary_title_el!: HTMLElement
    private summary_tbody_el!: HTMLTableSectionElement
    private bulk_load_btn!: HTMLButtonElement

    // Section Toggle States (Default: S, O umum, O fisik, P = true; A = false)
    private section_toggles: SectionToggles = {
        s: true,
        o_umum: true,
        o_fisik: true,
        a: false,
        p: true,
        // Default checked
        klinis: true,
        ekg: true,
        lab: true,
        radio: true,
    }

    private toggle_btns_map: Map<keyof SectionToggles, HTMLButtonElement> = new Map()

    // Copy button timer handler
    private copy_timeout: number | null = null

    // Cache store per visit ID
    private exam_cache: Map<string, PatientExamCacheItem> = new Map()

    private is_bulk_loading: boolean = false

    public static MODAL = {
        ID: 'sn-actions-modal-instance',
        WIDTH: 800,
        HEIGHT: 640,
    }

    constructor(parent: SatinDashUIFunction, ws: SatinDashUIWorkspace) {
        this.parent = parent
        this.ws = ws
        this.container_el = create_element('div', { classes: 'sn-actions-container' })
        this.btn_el = this.create_actions_btn()

        this.render_accordions()
        this.on_inject_update()
    }

    private render_accordions(): void {
        this.container_el.innerHTML = ''

        const konsul_accordion = this.create_konsul_accordion()
        const summary_accordion = this.create_summary_accordion()
        const diagnosis_accordion = this.create_accordion(
            'Diagnosis Pasien',
            create_element('div', { text: 'coming soon' })
        )

        this.container_el.append(
            konsul_accordion,
            summary_accordion,
            // diagnosis_accordion,
        )
    }

    private create_konsul_accordion(): HTMLElement {
        // Header
        this.konsul_title_el = create_element('span', {
            classes: 'sn-accordion-title',
            text: 'Konsul Pasien (0 pasien)',
        })

        const chevron = create_element('span', {
            classes: 'sn-accordion-icon',
            text: '▼',
        })

        const header = create_element('div', { classes: 'sn-accordion-header' }, [
            this.konsul_title_el,
            chevron,
        ])

        // Content - 50/50 Layout
        const left_panel = create_element('div', { classes: 'sn-konsul-panel left-panel' })
        const right_panel = create_element('div', { classes: 'sn-konsul-panel right-panel' })

        // Left Area: Select Dropdown + Load Button + Section Toggles + Subtitle
        const select_label = create_element('label', {
            classes: 'sn-field-label',
            text: 'Pilih Pasien "[MRS] Nama Pasien (No. RM)"',
        })

        this.select_el = create_element('select', {
            classes: 'sn-select-input',
        }) as HTMLSelectElement

        this.load_btn = create_element('button', {
            classes: 'sn-btn-load btn-actions',
            text: 'Muat Data',
            attrs: { disabled: 'true' },
        }) as HTMLButtonElement

        // Section Toggle Buttons Container
        this.toggle_container_el = create_element('div', {
            classes: 'sn-section-toggles-container',
            attrs: { style: 'display: none;' },
        })

        this.create_toggle_buttons()

        this.last_updated_el = create_element('span', {
            classes: 'sn-subtitle-updated',
            text: 'Terakhir diperbarui -',
        })

        this.select_el.addEventListener('change', () => {
            const selected_visit_id = this.select_el.value
            if (selected_visit_id) {
                this.load_btn.disabled = false
                const cache = this.exam_cache.get(selected_visit_id)
                if (cache) {
                    this.update_last_updated_text(cache.timestamp)
                    this.update_toggle_buttons_state(cache)
                    this.toggle_container_el.style.display = 'flex'
                } else {
                    this.last_updated_el.textContent = 'Terakhir diperbarui -'
                    this.toggle_container_el.style.display = 'none'
                }
            } else {
                this.load_btn.disabled = true
                this.last_updated_el.textContent = 'Terakhir diperbarui -'
                this.toggle_container_el.style.display = 'none'
            }
            this.update_output_text()
        })

        this.load_btn.addEventListener('click', () => {
            const selected_visit_id = this.select_el.value
            if (selected_visit_id) {
                this.handle_load_data(selected_visit_id)
            }
        })

        left_panel.append(
            select_label,
            this.select_el,
            this.load_btn,
            this.toggle_container_el,
            this.last_updated_el
        )

        // Right Area: Uneditable Textarea + Copy Button
        const output_label = create_element('label', {
            classes: 'sn-field-label',
            text: 'Draft Konsul',
        })

        this.output_textarea = create_element('textarea', {
            classes: 'sn-output-textarea',
            attrs: { readonly: 'true' },
        }) as HTMLTextAreaElement

        const copy_btn = create_element('button', {
            classes: 'btn-copy-action',
            text: 'Salin Konsul',
        })

        copy_btn.addEventListener('click', async (e: Event) => {
            e.stopPropagation()
            if (!this.output_textarea.value) return

            const success = await copy_text(this.output_textarea.value)

            if (success) {
                if (this.copy_timeout !== null) {
                    clearTimeout(this.copy_timeout)
                }

                copy_btn.innerText = 'Tersalin!'
                copy_btn.classList.add('copied')

                this.copy_timeout = window.setTimeout(() => {
                    copy_btn.innerText = 'Salin Konsul'
                    copy_btn.classList.remove('copied')
                    this.copy_timeout = null
                }, 2000)
            } else {
                Log.error('Failed to copy text')
            }
        })

        right_panel.append(output_label, this.output_textarea, copy_btn)

        // Wrapper Body
        const body_content = create_element('div', { classes: 'sn-konsul-container' }, [
            left_panel,
            right_panel,
        ])

        const body = create_element('div', { classes: 'sn-accordion-body' }, [body_content])

        const accordion_item = create_element('div', { classes: 'sn-accordion-item is-expanded' }, [
            header,
            body,
        ])

        header.addEventListener('click', () => {
            accordion_item.classList.toggle('is-expanded')
        })

        return accordion_item
    }

    private create_summary_accordion(): HTMLElement {
        // Header setup...
        this.summary_title_el = create_element('span', {
            classes: 'sn-accordion-title',
            text: 'Ringkasan Pasien (0 pasien)',
        })

        const chevron = create_element('span', {
            classes: 'sn-accordion-icon',
            text: '▼',
        })

        const header = create_element('div', { classes: 'sn-accordion-header' }, [
            this.summary_title_el,
            chevron,
        ])

        // Bulk Load Button
        this.bulk_load_btn = create_element('button', {
            classes: 'btn-actions btn-bulk-load',
            text: 'Muat Semua Data (0/0 pasien)',
            attrs: { disabled: 'true' },
        }) as HTMLButtonElement

        this.bulk_load_btn.addEventListener('click', (e: Event) => {
            e.stopPropagation()
            this.handle_bulk_load_data()
        })

        // Print Button
        const print_btn = create_element('button', {
            classes: 'btn-actions btn-print-summary',
            text: 'Cetak Ringkasan',
        }) as HTMLButtonElement

        print_btn.addEventListener('click', (e: Event) => {
            e.stopPropagation()
            this.handle_print_summary()
        })

        // Top Bar Container
        const top_bar = create_element('div', { classes: 'sn-summary-top-bar' }, [
            this.bulk_load_btn,
            print_btn,
        ])

        // Table setup...
        const table_head = create_element('thead', {}, [
            create_element('tr', {}, [
                create_element('th', { text: 'No.' }),
                create_element('th', { text: 'Nama Pasien' }),
                create_element('th', { text: 'TTV' }),
                create_element('th', { text: 'Anamnesis' }),
            ]),
        ])

        this.summary_tbody_el = create_element('tbody', {}) as HTMLTableSectionElement

        const summary_table = create_element('table', { classes: 'sn-summary-table' }, [
            table_head,
            this.summary_tbody_el,
        ])

        const table_wrapper = create_element('div', { classes: 'sn-table-container' }, [
            summary_table,
        ])

        const body_content = create_element('div', { classes: 'sn-summary-container' }, [
            top_bar,
            table_wrapper,
        ])

        const body = create_element('div', { classes: 'sn-accordion-body' }, [body_content])

        const accordion_item = create_element('div', { classes: 'sn-accordion-item is-expanded' }, [
            header,
            body,
        ])

        header.addEventListener('click', () => {
            accordion_item.classList.toggle('is-expanded')
        })

        return accordion_item
    }

    // Handler helper for printing/saving as PDF
    private handle_print_summary(): void {
        if (!this.summary_tbody_el || this.summary_tbody_el.rows.length === 0) return

        // 1. Create temporary print portal at body root
        const print_portal = create_element('div', { classes: 'sn-print-portal' })

        // 2. Build print header details
        const print_title = create_element('h2', { text: 'Ringkasan Pasien' })
        const print_date = create_element('p', {
            text: `Tanggal Cetak: ${new Date().toLocaleString('id-ID')}`,
        })
        const print_header = create_element('div', { classes: 'sn-print-header' }, [
            print_title,
            print_date,
        ])

        // 3. Clone table element to retain identical structure
        const table_head = create_element('thead', {}, [
            create_element('tr', {}, [
                create_element('th', { text: 'No.' }),
                create_element('th', { text: 'Nama Pasien' }),
                create_element('th', { text: 'TTV' }),
                create_element('th', { text: 'Anamnesis' }),
            ]),
        ])

        const table_body_clone = this.summary_tbody_el.cloneNode(true) as HTMLTableSectionElement

        const table_clone = create_element('table', { classes: 'sn-summary-table' }, [
            table_head,
            table_body_clone,
        ])

        // 4. Append to portal and inject into body
        print_portal.append(print_header, table_clone)
        document.body.appendChild(print_portal)

        // 5. Trigger print dialog
        window.print()

        // 6. Cleanup after print dialog closes
        document.body.removeChild(print_portal)
    }

    private create_toggle_buttons(): void {
        // Row 1: SOAP Toggles
        const soap_configs: { key: keyof SectionToggles; label: string }[] = [
            { key: 's', label: 'S' },
            { key: 'o_umum', label: 'OU' },
            { key: 'o_fisik', label: 'OF' },
            { key: 'a', label: 'A' },
            { key: 'p', label: 'P' },
        ]

        const soap_row = create_element('div', { classes: 'sn-toggle-row soap-row' })

        soap_configs.forEach(({ key, label }) => {
            const is_active = this.section_toggles[key]
            const btn = create_element('button', {
                classes: `sn-toggle-btn ${is_active ? 'is-active' : ''}`,
                text: label,
            }) as HTMLButtonElement

            btn.addEventListener('click', () => {
                if (btn.disabled) return
                this.section_toggles[key] = !this.section_toggles[key]
                btn.classList.toggle('is-active', this.section_toggles[key])
                this.update_output_text()
            })

            this.toggle_btns_map.set(key, btn)
            soap_row.append(btn)
        })

        // Row 2: Closing Attachment Toggles (25% each)
        const closing_configs: { key: keyof SectionToggles; label: string }[] = [
            { key: 'klinis', label: 'Klinis' },
            { key: 'ekg', label: 'EKG' },
            { key: 'lab', label: 'Lab' },
            { key: 'radio', label: 'Radio' },
        ]

        const closing_row = create_element('div', { classes: 'sn-toggle-row closing-row' })

        closing_configs.forEach(({ key, label }) => {
            const is_active = this.section_toggles[key]
            const btn = create_element('button', {
                classes: `sn-toggle-btn sn-toggle-btn-quarter ${is_active ? 'is-active' : ''}`,
                text: label,
            }) as HTMLButtonElement

            btn.addEventListener('click', () => {
                this.section_toggles[key] = !this.section_toggles[key]
                btn.classList.toggle('is-active', this.section_toggles[key])
                this.update_output_text()
            })

            this.toggle_btns_map.set(key, btn)
            closing_row.append(btn)
        })

        this.toggle_container_el.append(soap_row, closing_row)
    }

    private update_toggle_buttons_state(cache: PatientExamCacheItem): void {
        const toggle_data_presence: Record<keyof SectionToggles, boolean> = {
            s: cache.anamnesis.length > 0,
            o_umum: cache.px_umum.length > 0,
            o_fisik: cache.px_fisik.length > 0,
            a: cache.assessment.length > 0,
            p: cache.planning.length > 0,
            // Always enabled attachments
            klinis: true,
            ekg: true,
            lab: true,
            radio: true,
        }

        this.toggle_btns_map.forEach((btn, key) => {
            const has_data = toggle_data_presence[key]
            btn.disabled = !has_data
        })
    }

    private create_accordion(title: string, content_el: HTMLElement): HTMLElement {
        const header_title = create_element('span', {
            classes: 'sn-accordion-title',
            text: title,
        })

        const chevron = create_element('span', {
            classes: 'sn-accordion-icon',
            text: '▼',
        })

        const header = create_element('div', { classes: 'sn-accordion-header' }, [
            header_title,
            chevron,
        ])

        const body = create_element('div', { classes: 'sn-accordion-body' }, [content_el])

        const accordion_item = create_element('div', { classes: 'sn-accordion-item' }, [
            header,
            body,
        ])

        header.addEventListener('click', () => {
            accordion_item.classList.toggle('is-expanded')
        })

        return accordion_item
    }

    private format_px_umum_cell(item: PxUmumItem): string {
        const lines: string[] = []

        if (item.ku) lines.push(`KU ${item.ku}`)
        if (item.loc) lines.push(`Kesadaran ${item.loc}`)

        const { eye, verbal, motor } = item.gcs
        if (eye || verbal || motor) {
            lines.push(`GCS E${eye}V${verbal}M${motor}`)
        }

        const { sys, dia } = item.vital_sign.bp
        if (sys || dia) {
            lines.push(`TD ${sys}/${dia} mmHg`)
        }

        if (item.vital_sign.pr) lines.push(`N ${item.vital_sign.pr} x/menit`)
        if (item.vital_sign.temp) lines.push(`S ${item.vital_sign.temp} °C`)
        if (item.vital_sign.rr) lines.push(`RR ${item.vital_sign.rr} x/menit`)
        if (item.vital_sign.spo2) lines.push(`SpO2 ${item.vital_sign.spo2}%`)

        return lines.join('\n')
    }

    private format_closing_sentence(): string {
        const { klinis, ekg, lab, radio } = this.section_toggles
        const advice_suffix = 'Mohon advice selanjutnya dokter, terima kasih 🙏🏻'

        // Non-klinis attachments
        const attachments: string[] = []
        if (ekg) attachments.push('ekg')
        if (lab) attachments.push('lab')
        if (radio) attachments.push('radiologi')
        if (klinis) attachments.push('klinis pasien')

        let sentence = ''

        if ((!klinis && attachments.length > 0) || (klinis && attachments.length > 1)) {
            sentence += 'Hasil '
        }

        if (attachments.length > 1) {
            const last_attachment = attachments[attachments.length - 1]
            attachments[attachments.length - 1] = `dan ${last_attachment}`
        }

        if (attachments.length > 2) {
            sentence += attachments.join(', ')
        }
        else {
            sentence += attachments.join(' ')
        }

        if (attachments.length > 0) {
            sentence += ` terlampir. ${advice_suffix}`
        } else {
            sentence += advice_suffix
        }

        return sentence.charAt(0).toUpperCase() + sentence.slice(1)
    }

    private format_konsul_report(
        visit: SatinDashUIVisit,
        anamnesis_list: AnamnesisItem[],
        px_umum_list: PxUmumItem[],
        px_fisik_list: PxFisikItem[],
        assessment_list: AssessmentItem[],
        planning_list: PlanningItem[]
    ): string {
        let age = '?? tahun'
        const age_obj = get_age_metrics(visit.patient.demographic.birthdate)
        if (age_obj) {
            if (age_obj.y < 18) {
                age = `${age_obj.y} tahun, ${age_obj.m} bulan, ${age_obj.d} hari`
            } else {
                age = `${age_obj.y} tahun`
            }
        }

        const prefix = get_patient_prefix(
            age_obj?.y ?? 100,
            visit.patient.demographic.gender_id,
            visit.patient.demographic.marriage_status
        )
        const formatted_patient_name = `${prefix} ${format_medical_name(visit.patient.name)}`

        // S: Subjective
        let subjective_section = ''
        if (this.section_toggles.s && anamnesis_list.length > 0) {
            const latest_anamnesis = anamnesis_list[0]
            const plain_anamnesis = strip_html(latest_anamnesis.desc)
            if (plain_anamnesis) {
                subjective_section = `\n\nS:\n${plain_anamnesis}`
            }
        }

        // O: Objective
        const obj_parts: string[] = []
        if (this.section_toggles.o_umum && px_umum_list.length > 0) {
            const latest_px_umum = px_umum_list[0]
            const formatted_umum = this.format_px_umum_cell(latest_px_umum)
            if (formatted_umum) {
                obj_parts.push(formatted_umum)
            }
        }

        if (this.section_toggles.o_fisik && px_fisik_list.length > 0) {
            const latest_px_fisik = px_fisik_list[0]
            const plain_fisik = strip_html(latest_px_fisik.desc)
            if (plain_fisik) {
                obj_parts.push(plain_fisik)
            }
        }

        let objective_section = ''
        if (obj_parts.length > 0) {
            objective_section = `\n\nO:\n${obj_parts.join('\n\n')}`
        }

        // A: Assessment
        let assessment_section = ''
        let plain_assessment = ''
        if (this.section_toggles.a && assessment_list.length > 0) {
            const latest_assessment = assessment_list[0]
            plain_assessment = strip_html(latest_assessment.desc)
            if (plain_assessment) {
                assessment_section = `\n\nA:\n${plain_assessment}`
            }
        }

        // P: Planning
        let planning_section = ''
        if (this.section_toggles.p && planning_list.length > 0) {
            const latest_planning = planning_list[0]
            const plain_planning = strip_html(latest_planning.desc)
            if (plain_planning) {
                planning_section = `\n\nP:\n${plain_planning}`
            }
        }

        let ward_text = 'baru IGD'
        const is_er_ward = /^\s*\bRD\b/i.test(visit.room.name)
        if (!is_er_ward) ward_text = `${visit.room.name.replace('Bangsal ', '')}/${visit.room.bed_name}`
        const bed_name_head_text = is_er_ward ? '' : `${visit.room.bed_name}/`
        const insurance_head_text = is_er_ward ? `/${visit.patient.insurance.type}` : `${plain_assessment ? `/${plain_assessment.replace(/[\r\n]+/g, ', ')}` : ''}`

        const closing_sentence = this.format_closing_sentence()

        return `Assalamu'alaikum wr. wb. Dokter, mohon izin melaporkan pasien ${ward_text}.

*${bed_name_head_text}${formatted_patient_name}/${age}/${visit.patient.mrn}${insurance_head_text}*${subjective_section}${objective_section}${assessment_section}${planning_section}

${closing_sentence}`
    }

    private update_output_text(): void {
        const selected_visit_id = this.select_el.value
        if (!selected_visit_id) {
            this.output_textarea.value = ''
            return
        }

        const visit = this.parent.data.extracted_visits.get(selected_visit_id)
        if (visit) {
            const cache = this.exam_cache.get(selected_visit_id)
            const anamnesis_list = cache ? cache.anamnesis : []
            const px_umum_list = cache ? cache.px_umum : []
            const px_fisik_list = cache ? cache.px_fisik : []
            const assessment_list = cache ? cache.assessment : []
            const planning_list = cache ? cache.planning : []
            this.output_textarea.value = this.format_konsul_report(
                visit,
                anamnesis_list,
                px_umum_list,
                px_fisik_list,
                assessment_list,
                planning_list
            )
        } else {
            this.output_textarea.value = ''
        }
    }

    private update_last_updated_text(timestamp: number): void {
        const diff_ms = Date.now() - timestamp
        const diff_min = Math.floor(diff_ms / 60000)
        const diff_hr = Math.floor(diff_min / 60)

        let time_str = ''
        if (diff_min < 1) {
            time_str = 'baru saja'
        } else if (diff_min < 60) {
            time_str = `${diff_min} menit yll`
        } else if (diff_hr < 24) {
            time_str = `${diff_hr} jam yll`
        } else {
            time_str = 'sudah lama'
        }

        this.last_updated_el.textContent = `Terakhir diperbarui ${time_str}`
    }

    private async handle_load_data(visit_id: string): Promise<void> {
        const visit = this.parent.data.extracted_visits.get(visit_id)
        const registration_id = visit?.registration?.id

        this.select_el.disabled = true
        this.load_btn.disabled = true
        this.load_btn.innerText = 'Memuat data...'

        try {
            const [
                anamnesis_result,
                umum_result,
                fisik_result,
                assessment_result,
                planning_result,
            ] = await Promise.all([
                // Anamnesis (Subjective)
                registration_id
                    ? this.parent.engine.api.api_request<any[]>({
                        base_path: 'medicalrecord/anamnesis',
                        payload: new RequestPayloadBuilder({
                            KUNJUNGAN: visit_id,
                            PENDAFTARAN: registration_id,
                            page: 1,
                            start: 0,
                            limit: 25,
                        }),
                    })
                    : Promise.resolve(null),

                // Px Umum
                this.parent.engine.api.api_request<any[]>({
                    base_path: 'medicalrecord/pemeriksaan/umum/tandavital',
                    payload: new RequestPayloadBuilder({
                        KUNJUNGAN: visit_id,
                        page: 1,
                        start: 0,
                        limit: 25,
                    }),
                }),

                // Px Fisik
                registration_id
                    ? this.parent.engine.api.api_request<any[]>({
                        base_path: 'medicalrecord/pemeriksaan/fisik',
                        payload: new RequestPayloadBuilder({
                            KUNJUNGAN: visit_id,
                            PENDAFTARAN: registration_id,
                            page: 1,
                            start: 0,
                            limit: 25,
                        }),
                    })
                    : Promise.resolve(null),

                // Assessment / Diagnosis
                this.parent.engine.api.api_request<any[]>({
                    base_path: 'medicalrecord/penilaian/diagnosis',
                    payload: new RequestPayloadBuilder({
                        KUNJUNGAN: visit_id,
                        page: 1,
                        start: 0,
                        limit: 25,
                    }),
                }),

                // Planning / Therapy Plan
                this.parent.engine.api.api_request<any[]>({
                    base_path: 'medicalrecord/perencanaan/rencanaterapi',
                    payload: new RequestPayloadBuilder({
                        KUNJUNGAN: visit_id,
                        page: 1,
                        start: 0,
                        limit: 25,
                    }),
                }),
            ])

            // Parse Anamnesis
            let anamnesis_list: AnamnesisItem[] = []
            if (anamnesis_result && anamnesis_result.data && Array.isArray(anamnesis_result.data)) {
                anamnesis_list = anamnesis_result.data.map((raw: any) => ({
                    id: String(raw.ID || ''),
                    date: raw.TANGGAL || '',
                    desc: raw.DESKRIPSI || '',
                }))
                anamnesis_list.sort(
                    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
                )
            }

            // Parse Px Umum
            let px_umum_list: PxUmumItem[] = []
            if (umum_result && umum_result.data && Array.isArray(umum_result.data)) {
                px_umum_list = umum_result.data.map((raw: any) => ({
                    id: String(raw.ID || ''),
                    date: raw.TANGGAL || '',
                    ku: raw.KEADAAN_UMUM || '',
                    loc: raw.REFERENSI?.TINGKAT_KESADARAN?.DESKRIPSI || '',
                    gcs: {
                        eye: format_num_val(raw.EYE),
                        verbal: format_num_val(raw.VERBAL),
                        motor: format_num_val(raw.MOTORIK),
                    },
                    vital_sign: {
                        bp: {
                            sys: format_num_val(raw.SISTOLIK),
                            dia: format_num_val(raw.DISTOLIK),
                        },
                        pr: format_num_val(raw.FREKUENSI_NADI),
                        rr: format_num_val(raw.FREKUENSI_NAFAS),
                        temp: format_temp_val(raw.SUHU),
                        spo2: format_num_val(raw.SATURASI_O2),
                    },
                }))
                px_umum_list.sort(
                    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
                )
            }

            // Parse Px Fisik
            let px_fisik_list: PxFisikItem[] = []
            if (fisik_result && fisik_result.data && Array.isArray(fisik_result.data)) {
                px_fisik_list = fisik_result.data.map((raw: any) => ({
                    id: String(raw.ID || ''),
                    date: raw.TANGGAL || '',
                    desc: raw.DESKRIPSI || '',
                }))
                px_fisik_list.sort(
                    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
                )
            }

            // Parse Assessment
            let assessment_list: AssessmentItem[] = []
            if (assessment_result && assessment_result.data && Array.isArray(assessment_result.data)) {
                assessment_list = assessment_result.data.map((raw: any) => ({
                    id: String(raw.ID || ''),
                    date: raw.TANGGAL || '',
                    desc: raw.DIAGNOSIS || '',
                }))
                assessment_list.sort(
                    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
                )
            }

            // Parse Planning
            let planning_list: PlanningItem[] = []
            if (planning_result && planning_result.data && Array.isArray(planning_result.data)) {
                planning_list = planning_result.data.map((raw: any) => ({
                    id: String(raw.ID || ''),
                    date: raw.TANGGAL || '',
                    desc: raw.DESKRIPSI || '',
                }))
                planning_list.sort(
                    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
                )
            }

            const now = Date.now()
            const cache_item: PatientExamCacheItem = {
                timestamp: now,
                anamnesis: anamnesis_list,
                px_umum: px_umum_list,
                px_fisik: px_fisik_list,
                assessment: assessment_list,
                planning: planning_list,
            }

            this.exam_cache.set(visit_id, cache_item)

            this.update_last_updated_text(now)
            this.update_toggle_buttons_state(cache_item)
            this.toggle_container_el.style.display = 'flex'
            this.update_output_text()
        } catch (err) {
            Log.error('Failed to fetch patient exam data:', err)
        } finally {
            // Only unlock individual controls if we are NOT running a bulk load
            if (!this.is_bulk_loading) {
                this.select_el.disabled = false
                this.load_btn.disabled = false
                this.load_btn.innerText = 'Muat Data'
            }

            this.update_summary_table()
        }
    }

    private update_summary_table(): void {
        const visit_ids = this.ws.visit_ids || []
        const count = visit_ids.length

        if (this.summary_title_el) {
            this.summary_title_el.textContent = `Ringkasan Pasien (${count} pasien)`
        }

        if (this.bulk_load_btn && !this.is_bulk_loading) {
            this.bulk_load_btn.innerText = `Muat Semua Data (0/${count} pasien)`
            this.bulk_load_btn.disabled = count === 0
        }

        if (!this.summary_tbody_el) return

        this.summary_tbody_el.innerHTML = ''

        if (count === 0) {
            const empty_row = create_element('tr', {}, [
                create_element('td', {
                    text: 'Tidak ada data pasien.',
                    attrs: { colspan: '4', style: 'text-align: center;' },
                }),
            ])
            this.summary_tbody_el.append(empty_row)
            return
        }

        visit_ids.forEach((id) => {
            const visit = this.parent.data.extracted_visits.get(id)

            const td_queue = create_element('td', { classes: 'col-queue', text: '-' })
            const td_name = create_element('td', { classes: 'col-name' })
            const td_ttv = create_element('td', { classes: 'col-ttv' })
            const td_anamnesis = create_element('td', { classes: 'col-anamnesis', text: '-' })

            if (visit) {
                // 1. Queue Number
                td_queue.textContent = visit.room?.bed_name || '-'

                // 2. Name Column (Line 1: Name, Line 2: Age / MRN, Line 3: Insurance)
                const age_obj = get_age_metrics(visit.patient.demographic.birthdate)
                const prefix = get_patient_prefix(
                    age_obj?.y ?? 100,
                    visit.patient.demographic.gender_id,
                    visit.patient.demographic.marriage_status
                )

                const cleaned_name = format_medical_name(visit.patient.name)
                const shortened_name = this.format_shortened_name(cleaned_name)
                const name_str = `${prefix ? prefix + ' ' : ''}${shortened_name}`

                const age_str = this.format_summary_age(visit.patient.demographic.birthdate)
                const sub_details_str = `${age_str} / ${visit.patient.mrn}`

                // Insurance Type from visit.patient.insurance.type
                const insurance_str = visit.patient.insurance?.type || '-'

                const name_el = create_element('div', { classes: 'patient-name', text: name_str })
                const mrn_el = create_element('div', { classes: 'patient-mrn', text: sub_details_str })
                const insurance_el = create_element('div', { classes: 'patient-insurance', text: insurance_str })

                td_name.append(name_el, mrn_el, insurance_el)

                // 3. Cache Extraction (TTV & Anamnesis)
                const cache = this.exam_cache.get(id)
                let bp_text = 'TD -/-'
                let hr_text = 'N -'
                let anamnesis_text = '-'

                if (cache) {
                    // TTV from latest px_umum entry
                    if (cache.px_umum && cache.px_umum.length > 0) {
                        const vital = cache.px_umum[0]?.vital_sign
                        const sys = vital?.bp?.sys || '-'
                        const dia = vital?.bp?.dia || '-'
                        const pr = vital?.pr || '-'

                        bp_text = `TD ${sys}/${dia}`
                        hr_text = `N ${pr}`
                    }

                    // Anamnesis
                    if (cache.anamnesis && cache.anamnesis.length > 0) {
                        anamnesis_text = cache.anamnesis[0].desc || '-'
                    } else if (visit.diagnosis?.main_dx) {
                        anamnesis_text = `Dx Utama: ${visit.diagnosis.main_dx}`
                    }
                } else if (visit.diagnosis?.main_dx) {
                    anamnesis_text = `Dx Utama: ${visit.diagnosis.main_dx}`
                }

                const bp_el = create_element('div', { classes: 'ttv-bp', text: bp_text })
                const hr_el = create_element('div', { classes: 'ttv-hr', text: hr_text })
                td_ttv.append(bp_el, hr_el)

                td_anamnesis.textContent = anamnesis_text
            } else {
                td_name.textContent = `${this.ws.name} (${id})`
            }

            const row = create_element('tr', {}, [td_queue, td_name, td_ttv, td_anamnesis])
            this.summary_tbody_el.append(row)
        })
    }

    private async handle_bulk_load_data(): Promise<void> {
        const visit_ids = this.ws.visit_ids || []
        const total = visit_ids.length

        if (total === 0 || this.is_bulk_loading) return

        this.is_bulk_loading = true

        // Lock UI controls
        this.bulk_load_btn.disabled = true
        this.select_el.disabled = true
        this.load_btn.disabled = true

        let loaded_count = 0
        this.bulk_load_btn.innerText = `Memuat Semua Data (${loaded_count}/${total} pasien)`

        try {
            for (const visit_id of visit_ids) {
                try {
                    await this.handle_load_data(visit_id)
                } catch (err) {
                    Log.error(`Failed loading visit data for ${visit_id}:`, err)
                } finally {
                    loaded_count++
                    this.bulk_load_btn.innerText = `Memuat Semua Data (${loaded_count}/${total} pasien)`
                }
            }
        } finally {
            this.is_bulk_loading = false

            // Restore controls AND button text after ALL visits are loaded
            this.bulk_load_btn.innerText = `Muat Semua Data (${total}/${total} pasien)`
            this.bulk_load_btn.disabled = false

            this.select_el.disabled = false
            this.load_btn.innerText = 'Muat Data'
            this.load_btn.disabled = !this.select_el.value
        }
    }

    private format_summary_age(birthdate: string): string {
        const age_obj = get_age_metrics(birthdate)
        if (!age_obj) return '?? tahun'

        if (age_obj.y > 0) {
            return `${age_obj.y}th`
        } else if (age_obj.m > 0) {
            return `${age_obj.m}bl`
        } else {
            return `${age_obj.d}hr`
        }
    }

    private format_shortened_name(name: string): string {
        const trimmed = name.trim()
        if (trimmed.length <= 20) return trimmed

        const words = trimmed.split(/\s+/)

        // Single long word: truncate at 20 chars and append 3 dots
        if (words.length === 1) {
            return `${trimmed.slice(0, 20)}...`
        }

        // Multiple words: keep full words until character limit would be exceeded, then abbreviate remaining words
        let result = ''

        for (let i = 0; i < words.length; i++) {
            const word = words[i]
            const candidate = result ? `${result} ${word}` : word

            if (candidate.length <= 20) {
                result = candidate
            } else {
                // Abbreviate current word and all subsequent words to their first letter + '.'
                const remaining_abbr = words
                    .slice(i)
                    .map((w) => `${w.charAt(0).toUpperCase()}.`)
                    .join(' ')

                return `${result} ${remaining_abbr}`
            }
        }

        return result
    }

    public on_inject_update(): void {
        const visit_ids = this.ws.visit_ids || []
        const count = visit_ids.length

        this.update_summary_table()

        if (this.konsul_title_el) {
            this.konsul_title_el.textContent = `Konsul Pasien (${count} pasien)`
        }

        if (this.select_el) {
            const current_val = this.select_el.value
            this.select_el.innerHTML = ''

            if (visit_ids.length === 0) {
                const empty_opt = create_element('option', {
                    text: '-- Tidak Ada Pasien --',
                    attrs: { value: '' },
                })
                this.select_el.append(empty_opt)
                this.load_btn.disabled = true
                this.toggle_container_el.style.display = 'none'
                this.last_updated_el.textContent = 'Terakhir diperbarui -'
            } else {
                const default_opt = create_element('option', {
                    text: '-- Pilih Pasien --',
                    attrs: { value: '' },
                })
                this.select_el.append(default_opt)

                visit_ids.forEach((id) => {
                    const visit = this.parent.data.extracted_visits.get(id)
                    let prefix = ''
                    if (visit) {
                        const age_obj = get_age_metrics(visit.patient.demographic.birthdate)
                        prefix = get_patient_prefix(
                            age_obj?.y ?? 100,
                            visit.patient.demographic.gender_id,
                            visit.patient.demographic.marriage_status,
                        )
                    }
                    const mrs_fuzzy = get_fuzzy_time_yll(visit?.admission_date ?? '')
                    const mrs_text = `${mrs_fuzzy.text ? `${mrs_fuzzy.text}` : '--'}`
                    const label_text = visit
                        ? `[${mrs_text}] ${prefix ? prefix + ' ' : ''}${format_medical_name(visit.patient.name)} (${visit.patient.mrn})`
                        : `${this.ws.name} (${id})`

                    const opt = create_element('option', {
                        text: label_text,
                        attrs: { value: id },
                    }) as HTMLOptionElement

                    if (id === current_val) {
                        opt.selected = true
                    }
                    this.select_el.append(opt)
                })

                this.load_btn.disabled = !this.select_el.value
            }

            const selected_visit_id = this.select_el.value
            if (selected_visit_id) {
                const cache = this.exam_cache.get(selected_visit_id)
                if (cache) {
                    this.update_last_updated_text(cache.timestamp)
                    this.update_toggle_buttons_state(cache)
                    this.toggle_container_el.style.display = 'flex'
                } else {
                    this.last_updated_el.textContent = 'Terakhir diperbarui -'
                    this.toggle_container_el.style.display = 'none'
                }
            } else {
                this.toggle_container_el.style.display = 'none'
            }

            this.update_output_text()
        }
    }

    open_actions_modal(): ModalInstance | null {
        const parent_el = document.body

        const min_xgap = Math.max(10, Math.min(50, window.innerWidth * 0.05))
        const min_ygap = Math.max(10, Math.min(50, window.innerHeight * 0.05))
        const w = Math.min(window.innerWidth - min_xgap * 2, ActionsModalController.MODAL.WIDTH)
        const h = Math.min(window.innerHeight - min_ygap * 2, ActionsModalController.MODAL.HEIGHT)
        const x = Math.max(0, (window.innerWidth - w) / 2)
        const y = Math.max(0, (window.innerHeight - h) / 2)

        const { instance, is_existing } = ModalUI.fire({
            id: ActionsModalController.MODAL.ID + this.ws.id,
            title: `Aksi (${this.ws.name})`,
            content: this.container_el,
            parent_el: parent_el,
            options: {
                top: `${y}px`,
                left: `${x}px`,
                width: `${w}px`,
                height: `${h}px`,
            },
        })

        if (is_existing || !instance) return instance

        instance.body.style.padding = '0'
        instance.body.style.height = 'calc(100% - 38px)'
        return instance
    }

    create_actions_btn(): HTMLButtonElement {
        const actions_btn = create_element('button', {
            classes: 'btn-actions',
            text: 'Aksi',
        })

        actions_btn.addEventListener('click', (e: Event) => {
            e.stopPropagation()
            this.open_actions_modal()
        })

        return actions_btn
    }
}
