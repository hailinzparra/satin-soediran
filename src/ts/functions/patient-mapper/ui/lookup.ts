import {
    DatabaseItem,
    FetchSearchPayload,
    SoediranPatientMapperDatabase,
    TemplateItem,
} from '../../../types/functions/patient-mapper'
import { create_element } from '../../../utils/dom'
import { SOEDIRAN_PM_DATABASE } from '../database'

export type LookupSubmitCallback = (
    payload: FetchSearchPayload,
    doc_groups: string[][],
    room_groups: string[][]
) => void

export class PatientLookupUI {
    private container: HTMLElement
    private db: SoediranPatientMapperDatabase = SOEDIRAN_PM_DATABASE
    private on_submit_cb: LookupSubmitCallback | null = null

    private selected_docs: string[] = []
    private selected_rooms: string[] = []
    private is_more_options_open = false
    private selected_template_index = 0

    private form!: HTMLFormElement
    private mrn_input!: HTMLInputElement
    private name_input!: HTMLInputElement
    private ward_select!: HTMLSelectElement
    private status_select!: HTMLSelectElement
    private limit_input!: HTMLInputElement
    private date_enable_chk!: HTMLInputElement
    private date_start_input!: HTMLInputElement
    private date_end_input!: HTMLInputElement
    private more_options_el!: HTMLDivElement
    private chevron_icon!: SVGElement
    private template_btn!: HTMLButtonElement
    private template_label!: HTMLSpanElement
    private template_menu!: HTMLDivElement
    private template_search!: HTMLInputElement
    private template_list!: HTMLDivElement
    private doc_tags_el!: HTMLDivElement
    private doc_input!: HTMLInputElement
    private doc_autocomplete!: HTMLDivElement
    private room_tags_el!: HTMLDivElement
    private room_input!: HTMLInputElement
    private room_autocomplete!: HTMLDivElement
    private submit_btn!: HTMLButtonElement

    constructor(container: HTMLElement, on_submit?: LookupSubmitCallback) {
        this.container = container
        if (on_submit) this.on_submit_cb = on_submit
        this.build_dom()
        this.bind_events()
        this.render_templates()
    }

    on_submit(cb: LookupSubmitCallback): void {
        this.on_submit_cb = cb
    }

    set_loading(is_loading: boolean): void {
        this.submit_btn.disabled = is_loading
        this.submit_btn.textContent = is_loading ? 'Searching...' : 'Search Patients'
    }

    private build_dom(): void {
        const c = create_element

        this.mrn_input = c('input', {
            id: 'pm-form-mrn',
            classes: 'pm-input',
            attrs: { type: 'text', placeholder: 'Ex: 123456' },
        }) as HTMLInputElement

        this.name_input = c('input', {
            id: 'pm-form-name',
            classes: 'pm-input',
            attrs: { type: 'text', placeholder: 'Ex: John Doe' },
        }) as HTMLInputElement

        this.ward_select = c('select', {
            id: 'pm-form-ward',
            classes: 'pm-select',
        }, this.db.ward_options.map(opt =>
            c('option', { attrs: { value: opt.value }, text: opt.text })
        )) as HTMLSelectElement

        this.template_label = c('span', { classes: 'pm-truncate', text: '-- Choose Preset Template --' }) as HTMLSpanElement
        this.template_btn = c('button', {
            classes: 'pm-dropdown-btn',
            attrs: { type: 'button' },
        }, [
            this.template_label,
            c('span', { classes: 'pm-chevron', text: '▾' }),
        ]) as HTMLButtonElement

        this.template_search = c('input', {
            classes: 'pm-input pm-input-sm',
            attrs: { type: 'text', placeholder: 'Filter templates...' },
        }) as HTMLInputElement

        this.template_list = c('div', { classes: 'pm-dropdown-list' }) as HTMLDivElement

        this.template_menu = c('div', {
            classes: 'pm-dropdown-menu pm-hidden',
        }, [
            c('div', { classes: 'pm-dropdown-search-wrap' }, [this.template_search]),
            this.template_list,
        ]) as HTMLDivElement

        const template_wrap = c('div', { classes: 'pm-dropdown-wrap' }, [
            this.template_btn,
            this.template_menu,
        ])

        this.doc_tags_el = c('div', { classes: 'pm-tags-wrap' }) as HTMLDivElement
        this.doc_input = c('input', {
            classes: 'pm-input pm-input-tag',
            attrs: { type: 'text', placeholder: 'Type doctor name (use ; to separate groups)...' },
        }) as HTMLInputElement
        this.doc_autocomplete = c('div', { classes: 'pm-autocomplete pm-hidden' }) as HTMLDivElement

        this.room_tags_el = c('div', { classes: 'pm-tags-wrap' }) as HTMLDivElement
        this.room_input = c('input', {
            classes: 'pm-input pm-input-tag',
            attrs: { type: 'text', placeholder: 'Type room name (use ; to separate groups)...' },
        }) as HTMLInputElement
        this.room_autocomplete = c('div', { classes: 'pm-autocomplete pm-hidden' }) as HTMLDivElement

        this.status_select = c('select', { classes: 'pm-select' }, [
            c('option', { attrs: { value: '1' }, text: 'Active (1)' }),
            c('option', { attrs: { value: '2' }, text: 'Completed / Discharged (2)' }),
            c('option', { attrs: { value: '' }, text: 'All Statuses' }),
        ]) as HTMLSelectElement

        this.limit_input = c('input', {
            classes: 'pm-input',
            attrs: { type: 'number', value: '50', min: '1', max: '500' },
        }) as HTMLInputElement

        this.date_enable_chk = c('input', {
            attrs: { type: 'checkbox', id: 'pm-date-enable' },
        }) as HTMLInputElement

        const today_str = new Date().toISOString().split('T')[0]
        this.date_start_input = c('input', {
            classes: 'pm-input',
            attrs: { type: 'date', value: today_str, disabled: 'true' },
        }) as HTMLInputElement

        this.date_end_input = c('input', {
            classes: 'pm-input',
            attrs: { type: 'date', value: today_str, disabled: 'true' },
        }) as HTMLInputElement

        this.chevron_icon = c('svg', {
            classes: 'pm-icon-sm',
            attrs: { fill: 'none', stroke: 'currentColor', viewBox: '0 0 24 24' },
        }, [
            c('path', { attrs: { 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-width': '2', d: 'M19 9l-7 7-7-7' } }),
        ]) as SVGElement

        const toggle_more_btn = c('button', {
            classes: 'pm-btn-link',
            attrs: { type: 'button' },
        }, [
            c('span', { text: 'Advanced Filters & Presets' }),
            this.chevron_icon,
        ])

        toggle_more_btn.addEventListener('click', () => {
            this.is_more_options_open = !this.is_more_options_open
            this.more_options_el.classList.toggle('pm-hidden', !this.is_more_options_open)
            this.chevron_icon.style.transform = this.is_more_options_open ? 'rotate(180deg)' : 'rotate(0deg)'
        })

        this.more_options_el = c('div', { classes: 'pm-more-options pm-hidden' }, [
            c('div', { classes: 'pm-field' }, [
                c('label', { classes: 'pm-label', text: 'Preset Template' }),
                template_wrap,
            ]),
            c('div', { classes: 'pm-field' }, [
                c('label', { classes: 'pm-label', text: 'Doctors (DPJP)' }),
                c('div', { classes: 'pm-tag-box' }, [
                    this.doc_tags_el,
                    this.doc_input,
                    this.doc_autocomplete,
                ]),
            ]),
            c('div', { classes: 'pm-field' }, [
                c('label', { classes: 'pm-label', text: 'Rooms / Wards' }),
                c('div', { classes: 'pm-tag-box' }, [
                    this.room_tags_el,
                    this.room_input,
                    this.room_autocomplete,
                ]),
            ]),
            c('div', { classes: 'pm-grid-2' }, [
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'Visit Status' }),
                    this.status_select,
                ]),
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'Result Limit' }),
                    this.limit_input,
                ]),
            ]),
            c('div', { classes: 'pm-field' }, [
                c('label', { classes: 'pm-checkbox-row' }, [
                    this.date_enable_chk,
                    c('span', { text: 'Filter by Admission Date Range' }),
                ]),
                c('div', { classes: 'pm-grid-2 pm-mt-1' }, [
                    this.date_start_input,
                    this.date_end_input,
                ]),
            ]),
        ]) as HTMLDivElement

        const reset_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary',
            attrs: { type: 'button' },
            text: 'Reset',
        })
        reset_btn.addEventListener('click', () => this.reset_form())

        this.submit_btn = c('button', {
            classes: 'pm-btn pm-btn-primary',
            attrs: { type: 'submit' },
            text: 'Search Patients',
        }) as HTMLButtonElement

        this.form = c('form', { classes: 'pm-lookup-form', attrs: { autocomplete: 'off' } }, [
            c('div', { classes: 'pm-grid-3' }, [
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'MRN' }),
                    this.mrn_input,
                ]),
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'Patient Name' }),
                    this.name_input,
                ]),
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'Ward Type' }),
                    this.ward_select,
                ]),
            ]),
            c('div', { classes: 'pm-lookup-actions' }, [
                toggle_more_btn,
                c('div', { classes: 'pm-btn-group' }, [
                    reset_btn,
                    this.submit_btn,
                ]),
            ]),
            this.more_options_el,
        ]) as HTMLFormElement

        this.container.innerHTML = ''
        this.container.appendChild(this.form)
    }

    private bind_events(): void {
        this.date_enable_chk.addEventListener('change', () => {
            const enabled = this.date_enable_chk.checked
            this.date_start_input.disabled = !enabled
            this.date_end_input.disabled = !enabled
        })

        this.template_btn.addEventListener('click', (e) => {
            e.stopPropagation()
            this.template_menu.classList.toggle('pm-hidden')
            if (!this.template_menu.classList.contains('pm-hidden')) {
                this.template_search.focus()
            }
        })

        this.template_search.addEventListener('input', () => {
            this.render_templates(this.template_search.value)
        })

        this.setup_autocomplete(
            this.doc_input,
            this.doc_autocomplete,
            () => this.db.doctor_database,
            this.selected_docs,
            () => this.render_tags(this.doc_tags_el, this.selected_docs, this.db.doctor_database)
        )

        this.setup_autocomplete(
            this.room_input,
            this.room_autocomplete,
            () => this.db.room_database,
            this.selected_rooms,
            () => this.render_tags(this.room_tags_el, this.selected_rooms, this.db.room_database)
        )

        this.form.addEventListener('submit', (e) => {
            e.preventDefault()
            if (!this.on_submit_cb) return

            const payload: FetchSearchPayload = {
                mrn: this.mrn_input.value.trim(),
                name: this.name_input.value.trim(),
                ward_type: this.ward_select.value,
                date_filter_enabled: this.date_enable_chk.checked,
                date_range: {
                    start: this.date_start_input.value,
                    end: this.date_end_input.value,
                },
                status: this.status_select.value,
                limit: this.limit_input.value || '50',
            }

            const doc_groups = this.split_groups(this.selected_docs)
            const room_groups = this.split_groups(this.selected_rooms)
            this.on_submit_cb(payload, doc_groups, room_groups)
        })
    }

    private split_groups(items: string[]): string[][] {
        const groups: string[][] = [[]]
        items.forEach(item => {
            if (item === ';') {
                groups.push([])
            } else {
                groups[groups.length - 1].push(item)
            }
        })
        return groups.filter(g => g.length > 0)
    }

    private setup_autocomplete(
        input: HTMLInputElement,
        dropdown: HTMLDivElement,
        get_items: () => DatabaseItem[],
        target_array: string[],
        render_fn: () => void
    ): void {
        const show_matches = (query: string) => {
            const q = query.trim().toLowerCase()
            if (!q) {
                dropdown.classList.add('pm-hidden')
                return
            }
            if (q === ';') {
                target_array.push(';')
                input.value = ''
                dropdown.classList.add('pm-hidden')
                render_fn()
                return
            }
            const matches = get_items().filter(item =>
                item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q)
            ).slice(0, 15)

            if (matches.length === 0) {
                dropdown.classList.add('pm-hidden')
                return
            }

            dropdown.innerHTML = ''
            matches.forEach(item => {
                const row = create_element('button', {
                    classes: 'pm-autocomplete-item',
                    attrs: { type: 'button' },
                    text: `${item.name} (${item.id})`,
                })
                row.addEventListener('click', () => {
                    target_array.push(item.id)
                    input.value = ''
                    dropdown.classList.add('pm-hidden')
                    render_fn()
                })
                dropdown.appendChild(row)
            })
            dropdown.classList.remove('pm-hidden')
        }

        input.addEventListener('input', () => show_matches(input.value))
        input.addEventListener('blur', () => {
            setTimeout(() => dropdown.classList.add('pm-hidden'), 180)
        })
    }

    private render_tags(container: HTMLDivElement, items: string[], db_list: DatabaseItem[]): void {
        container.innerHTML = ''
        items.forEach((id, idx) => {
            const is_sep = id === ';'
            const label = is_sep ? 'OR (;)' : (db_list.find(x => x.id === id)?.name || id)
            const tag = create_element('span', {
                classes: is_sep ? 'pm-tag pm-tag-sep' : 'pm-tag',
            }, [
                create_element('span', { text: label }),
                create_element('button', {
                    classes: 'pm-tag-remove',
                    attrs: { type: 'button' },
                    text: '×',
                }),
            ])
            tag.querySelector('.pm-tag-remove')?.addEventListener('click', () => {
                items.splice(idx, 1)
                this.render_tags(container, items, db_list)
            })
            container.appendChild(tag)
        })
    }

    private render_templates(filter: string = ''): void {
        this.template_list.innerHTML = ''
        const q = filter.trim().toLowerCase()
        const filtered = this.db.templates.filter(t => !q || t.name.toLowerCase().includes(q))

        filtered.forEach((tpl, idx) => {
            const btn = create_element('button', {
                classes: `pm-dropdown-item ${idx === this.selected_template_index ? 'pm-active' : ''}`,
                attrs: { type: 'button' },
                text: tpl.name,
            })
            btn.addEventListener('click', () => {
                this.apply_template(tpl)
                this.selected_template_index = idx
                this.template_label.textContent = tpl.name
                this.template_menu.classList.add('pm-hidden')
            })
            this.template_list.appendChild(btn)
        })
    }

    private apply_template(tpl: TemplateItem): void {
        this.selected_docs = [...tpl.docs]
        this.selected_rooms = [...tpl.rooms]
        this.ward_select.value = tpl.ward_type || ''
        this.render_tags(this.doc_tags_el, this.selected_docs, this.db.doctor_database)
        this.render_tags(this.room_tags_el, this.selected_rooms, this.db.room_database)
    }

    reset_form(): void {
        this.mrn_input.value = ''
        this.name_input.value = ''
        this.ward_select.value = ''
        this.status_select.value = '1'
        this.limit_input.value = '50'
        this.date_enable_chk.checked = false
        this.date_start_input.disabled = true
        this.date_end_input.disabled = true
        this.selected_docs = []
        this.selected_rooms = []
        this.template_label.textContent = '-- Choose Preset Template --'
        this.render_tags(this.doc_tags_el, this.selected_docs, this.db.doctor_database)
        this.render_tags(this.room_tags_el, this.selected_rooms, this.db.room_database)
    }
}
