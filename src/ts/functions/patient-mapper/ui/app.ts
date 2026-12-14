import Swal from 'sweetalert2'
import { SatinEngine } from '../../../engine/base'
import { SatinDriver } from '../../../types/driver'
import {
    FetchSearchPayload,
    MyPatientsViewMode,
    NoteDayFilter,
    NoteRoleFilter,
    PatientData,
    SyncedUserData,
} from '../../../types/functions/patient-mapper'
import { create_element } from '../../../utils/dom'
import { Log } from '../../../utils/logger'
import { PatientMapperApi } from '../api'
import { PmBeacon } from '../beacon'
import { Patient, PatientList } from '../clinical'
import { SoediranLookupHelper } from '../database'
import { pm_utils } from '../utils'
import { PmFirebaseVault } from '../vault'
import { PatientLookupUI } from './lookup'
import { MyPatientsUI } from './my-patients'
import { NotesPanelUI } from './notes-panel'

type ActiveView = 'all_patients' | 'my_patients' | 'settings' | 'beacon'

export class PatientMapperApp {
    private engine: SatinEngine
    private root_el: HTMLElement
    private api: PatientMapperApi
    private swal: typeof Swal

    private is_open = false
    private active_view: ActiveView = 'all_patients'
    private active_list_id: string | null = null
    private current_user: SyncedUserData | null = null
    private lists: PatientList[] = []
    private search_results: Patient[] = []
    private selected_search_ids = new Set<string>()

    private overlay_el!: HTMLDivElement
    private modal_root!: HTMLDivElement
    private sidebar_el!: HTMLElement
    private user_avatar_el!: HTMLDivElement
    private user_name_el!: HTMLSpanElement
    private status_dot_el!: HTMLSpanElement
    private status_text_el!: HTMLSpanElement
    private domain_select!: HTMLSelectElement
    private my_patients_badge!: HTMLSpanElement
    private accordion_list_el!: HTMLDivElement
    private nav_buttons: Map<ActiveView, HTMLButtonElement> = new Map()
    private nav_beacon_btn!: HTMLButtonElement

    private view_all_el!: HTMLDivElement
    private view_my_el!: HTMLDivElement
    private view_settings_el!: HTMLDivElement
    private view_beacon_el!: HTMLDivElement

    private search_results_el!: HTMLDivElement
    private lookup_ui!: PatientLookupUI
    private notes_panel!: NotesPanelUI
    private my_patients_ui: MyPatientsUI | null = null

    constructor(engine: SatinEngine, root_el: HTMLElement) {
        this.engine = engine
        this.root_el = root_el
        this.api = new PatientMapperApi(engine)

        this.modal_root = create_element('div', { id: 'pm-modal-root', classes: 'pm-modal-root' }) as HTMLDivElement
        this.swal = Swal.mixin({
            target: this.modal_root,
            cancelButtonText: 'Close',
            showCloseButton: true,
            buttonsStyling: false,
            customClass: {
                popup: 'pm-swal-popup',
                actions: 'pm-swal-actions',
                confirmButton: 'pm-btn pm-btn-primary',
                cancelButton: 'pm-btn pm-btn-secondary',
                denyButton: 'pm-btn pm-btn-danger',
            },
        })

        this.ensure_jakarta_font()
        this.load_saved_data()
        this.build_ui()
        this.notes_panel = new NotesPanelUI(this.overlay_el, {
            api: this.api,
            current_user: () => this.current_user,
            default_role: () => this.get_pm_settings().note_default_role,
            default_day: () => this.get_pm_settings().note_default_day,
            swal: this.swal,
        })
        this.overlay_el.appendChild(this.modal_root)

        if (this.get_pm_settings().dev_mode) {
            PmBeacon.init()
        }
    }

    private get_pm_settings() {
        return this.engine.drivers[SatinDriver.PatientMapperSettings].data
    }

    private load_saved_data(): void {
        const raw_lists = this.engine.drivers[SatinDriver.PatientMapperLists].data.lists || []
        this.lists = raw_lists.map(l => PatientList.from_json(l))
        if (this.lists.length > 0 && !this.active_list_id) {
            this.active_list_id = this.lists[0].id
        }
    }

    private async save_lists(): Promise<void> {
        await this.engine.drivers[SatinDriver.PatientMapperLists].update({
            lists: this.lists.map(l => l.to_json()),
        })
        this.render_sidebar_lists()
    }

    private build_ui(): void {
        const c = create_element

        this.root_el.style.visibility = 'hidden'
        this.root_el.style.opacity = '0'

        const launch_btn = this.build_launcher_btn()

        this.sidebar_el = this.build_sidebar()

        this.view_all_el = this.build_all_patients_view()
        this.view_my_el = c('div', { classes: 'pm-view pm-hidden' }) as HTMLDivElement
        this.view_settings_el = this.build_settings_view()
        this.view_beacon_el = this.build_beacon_view()

        const main_area = c('main', { classes: 'pm-main' }, [
            this.view_all_el,
            this.view_my_el,
            this.view_settings_el,
            this.view_beacon_el,
        ])

        const close_overlay_btn = c('button', {
            classes: 'pm-overlay-close',
            attrs: { type: 'button', title: 'Close Patient Mapper (Esc)' },
            text: '×',
        })
        close_overlay_btn.addEventListener('click', () => this.toggle_overlay(false))

        const shell = c('div', { classes: 'pm-shell' }, [
            this.sidebar_el,
            main_area,
            close_overlay_btn,
        ])

        this.overlay_el = c('div', {
            id: 'pm-overlay',
            classes: 'pm-overlay pm-hidden',
        }, [shell]) as HTMLDivElement
        this.overlay_el.style.display = 'none'

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.is_open) {
                this.toggle_overlay(false)
            }
        })

        this.root_el.append(launch_btn, this.overlay_el)
        this.switch_view('all_patients')
        this.render_sidebar_lists()
        this.reveal_when_styled(launch_btn)
    }

    private build_launcher_btn(): HTMLButtonElement {
        const c = create_element
        const storage_key = 'satin_pm_launcher_state'
        const default_right = 22
        const tuck_threshold = 28

        let is_tucked = false
        let saved_top: number | null = null
        try {
            const raw = localStorage.getItem(storage_key)
            if (raw) {
                const parsed = JSON.parse(raw)
                if (typeof parsed.tucked === 'boolean') is_tucked = parsed.tucked
                if (typeof parsed.top === 'number') saved_top = parsed.top
            }
        } catch {
            // ignore storage errors
        }

        const arrow_svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        arrow_svg.setAttribute('class', 'pm-launch-arrow')
        arrow_svg.setAttribute('fill', 'none')
        arrow_svg.setAttribute('stroke', 'currentColor')
        arrow_svg.setAttribute('viewBox', '0 0 24 24')
        const arrow_path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        arrow_path.setAttribute('stroke-linecap', 'round')
        arrow_path.setAttribute('stroke-linejoin', 'round')
        arrow_path.setAttribute('stroke-width', '2.5')
        arrow_path.setAttribute('d', 'M15 19l-7-7 7-7')
        arrow_svg.appendChild(arrow_path)

        const launch_btn = c('button', {
            id: 'pm-launch-btn',
            classes: `pm-launch-btn ${is_tucked ? 'pm-tucked' : ''}`.trim(),
            attrs: {
                type: 'button',
                title: is_tucked ? 'Show Patient Mapper' : 'Toggle Patient Mapper (drag vertically, or right to tuck)',
            },
        }, [
            c('span', { classes: 'pm-launch-label', text: 'PM' }),
            arrow_svg,
        ]) as HTMLButtonElement

        const clamp_top = (top: number): number => {
            const height = launch_btn.offsetHeight || 44
            const max_top = Math.max(12, window.innerHeight - height - 12)
            return Math.min(Math.max(12, top), max_top)
        }

        const apply_top = (top: number) => {
            launch_btn.style.bottom = 'auto'
            launch_btn.style.top = `${clamp_top(top)}px`
        }

        if (saved_top !== null) {
            requestAnimationFrame(() => apply_top(saved_top as number))
        }

        const save_state = () => {
            try {
                const rect = launch_btn.getBoundingClientRect()
                localStorage.setItem(storage_key, JSON.stringify({
                    top: Math.round(rect.top),
                    tucked: is_tucked,
                }))
            } catch {
                // ignore storage errors
            }
        }

        const set_tucked = (tucked: boolean) => {
            is_tucked = tucked
            launch_btn.style.right = ''
            launch_btn.classList.toggle('pm-tucked', is_tucked)
            launch_btn.title = is_tucked
                ? 'Show Patient Mapper'
                : 'Toggle Patient Mapper (drag vertically, or right to tuck)'
            save_state()
        }

        let drag_start_x = 0
        let drag_start_y = 0
        let drag_start_top = 0
        let did_drag = false
        let is_pointer_down = false

        const on_pointer_move = (e: PointerEvent) => {
            if (!is_pointer_down) return
            const dx = e.clientX - drag_start_x
            const dy = e.clientY - drag_start_y

            if (!did_drag && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
                did_drag = true
                launch_btn.classList.add('pm-dragging')
            }

            if (!did_drag) return

            apply_top(drag_start_top + dy)

            if (!is_tucked) {
                const next_right = Math.max(0, Math.min(default_right, default_right - dx))
                launch_btn.style.right = `${next_right}px`
                if (dx >= tuck_threshold) {
                    launch_btn.classList.add('pm-tucked')
                } else {
                    launch_btn.classList.remove('pm-tucked')
                }
            } else if (dx <= -20) {
                launch_btn.classList.remove('pm-tucked')
                launch_btn.style.right = `${Math.min(default_right, Math.abs(dx) - 20)}px`
            }
        }

        const on_pointer_up = (e: PointerEvent) => {
            if (!is_pointer_down) return
            is_pointer_down = false
            launch_btn.classList.remove('pm-dragging')
            window.removeEventListener('pointermove', on_pointer_move)
            window.removeEventListener('pointerup', on_pointer_up)

            if (!did_drag) return

            const dx = e.clientX - drag_start_x
            if (!is_tucked && dx >= tuck_threshold) {
                set_tucked(true)
            } else if (is_tucked && dx <= -20) {
                set_tucked(false)
            } else {
                launch_btn.style.right = ''
                launch_btn.classList.toggle('pm-tucked', is_tucked)
                save_state()
            }
        }

        launch_btn.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return
            is_pointer_down = true
            did_drag = false
            drag_start_x = e.clientX
            drag_start_y = e.clientY
            drag_start_top = launch_btn.getBoundingClientRect().top
            window.addEventListener('pointermove', on_pointer_move)
            window.addEventListener('pointerup', on_pointer_up)
        })

        launch_btn.addEventListener('click', () => {
            if (did_drag) {
                did_drag = false
                return
            }
            if (is_tucked) {
                set_tucked(false)
                return
            }
            this.toggle_overlay()
        })

        window.addEventListener('resize', () => {
            if (launch_btn.style.top) {
                apply_top(parseFloat(launch_btn.style.top))
            }
        })

        return launch_btn
    }

    private ensure_jakarta_font(): void {
        const font_id = '__satin_pm_jakarta_font__'
        if (document.getElementById(font_id)) return
        const link = document.createElement('link')
        link.id = font_id
        link.rel = 'stylesheet'
        link.href = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap'
        document.head?.appendChild(link)
    }

    private svg_icon(path_d: string, classes: string = 'pm-nav-icon', stroke_width: number = 2): SVGElement {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        svg.setAttribute('class', classes)
        svg.setAttribute('fill', 'none')
        svg.setAttribute('stroke', 'currentColor')
        svg.setAttribute('viewBox', '0 0 24 24')
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        path.setAttribute('stroke-linecap', 'round')
        path.setAttribute('stroke-linejoin', 'round')
        path.setAttribute('stroke-width', String(stroke_width))
        path.setAttribute('d', path_d)
        svg.appendChild(path)
        return svg
    }

    private build_sidebar(): HTMLElement {
        const c = create_element
        let is_collapsed = this.get_pm_settings().is_sidebar_collapsed === true

        const toggle_btn = c('button', {
            id: 'pm-sidebar-toggle-btn',
            classes: 'pm-sidebar-toggle-btn',
            attrs: { type: 'button', title: 'Collapse / Expand Sidebar' },
        }, [
            this.svg_icon('M15 19l-7-7 7-7', 'pm-sidebar-toggle-icon', 2),
        ])

        this.user_avatar_el = c('div', { classes: 'pm-avatar', text: '-' }) as HTMLDivElement
        this.user_name_el = c('span', { classes: 'pm-user-name', text: 'Not Synced' }) as HTMLSpanElement
        this.status_dot_el = c('span', { classes: 'pm-status-dot' }) as HTMLSpanElement
        this.status_text_el = c('span', { classes: 'pm-status-text', text: 'Click Sync' }) as HTMLSpanElement

        const sync_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-sm pm-w-full',
            attrs: { type: 'button' },
            text: 'Refresh Session',
        })
        sync_btn.addEventListener('click', () => this.sync_user_session(sync_btn))

        const domains = Array.from(new Set([
            location.origin,
            ...this.engine.api.active_driver.config.domains,
        ]))
        const current_domain = this.get_pm_settings().active_domain || location.origin
        this.domain_select = c('select', { classes: 'pm-select pm-select-sm' },
            domains.map(d => c('option', {
                attrs: { value: d, ...(d === current_domain ? { selected: 'true' } : {}) },
                text: d.replace(/^https?:\/\//, ''),
            }))
        ) as HTMLSelectElement
        this.domain_select.addEventListener('change', async () => {
            await this.engine.drivers[SatinDriver.PatientMapperSettings].update({
                active_domain: this.domain_select.value,
            })
        })

        const nav_all = c('button', {
            classes: 'pm-nav-item pm-active',
            attrs: { type: 'button', title: 'All Patients' },
        }, [
            this.svg_icon('M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10'),
            c('span', { classes: 'pm-nav-text', text: 'All Patients' }),
        ]) as HTMLButtonElement
        nav_all.addEventListener('click', () => this.switch_view('all_patients'))
        this.nav_buttons.set('all_patients', nav_all)

        this.my_patients_badge = c('span', { classes: 'pm-badge pm-badge-blue pm-badge-expanded', text: '0' }) as HTMLSpanElement
        const nav_my = c('button', {
            classes: 'pm-nav-item pm-nav-between',
            attrs: { type: 'button', title: 'My Patients' },
        }, [
            c('span', { classes: 'pm-nav-left' }, [
                this.svg_icon('M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z'),
                c('span', { classes: 'pm-nav-text', text: 'My Patients' }),
            ]),
            this.my_patients_badge,
        ]) as HTMLButtonElement
        nav_my.addEventListener('click', () => this.switch_view('my_patients'))
        this.nav_buttons.set('my_patients', nav_my)

        const new_list_btn = c('button', {
            classes: 'pm-subnav-action',
            attrs: { type: 'button' },
            text: '+ New List',
        })
        new_list_btn.addEventListener('click', () => this.prompt_create_list())

        const import_file_btn = c('button', {
            classes: 'pm-subnav-action',
            attrs: { type: 'button' },
            text: '↑ Import File',
        })
        import_file_btn.addEventListener('click', () => this.handle_import_file())

        const import_cloud_btn = c('button', {
            classes: 'pm-subnav-action',
            attrs: { type: 'button' },
            text: '☁ Import Cloud',
        })
        import_cloud_btn.addEventListener('click', () => this.handle_import_cloud())

        this.accordion_list_el = c('div', { classes: 'pm-subnav-list' }) as HTMLDivElement

        const nav_settings = c('button', {
            classes: 'pm-nav-item',
            attrs: { type: 'button', title: 'Settings' },
        }, [
            this.svg_icon('M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z'),
            c('span', { classes: 'pm-nav-text', text: 'Settings' }),
        ]) as HTMLButtonElement
        nav_settings.addEventListener('click', () => this.switch_view('settings'))
        this.nav_buttons.set('settings', nav_settings)

        this.nav_beacon_btn = c('button', {
            classes: `pm-nav-item ${this.get_pm_settings().dev_mode ? '' : 'pm-hidden'}`,
            attrs: { type: 'button', title: 'Debug Console' },
        }, [
            this.svg_icon('M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z'),
            c('span', { classes: 'pm-nav-text', text: 'Debug Console' }),
        ]) as HTMLButtonElement
        this.nav_beacon_btn.addEventListener('click', () => this.switch_view('beacon'))
        this.nav_buttons.set('beacon', this.nav_beacon_btn)

        const sidebar = c('aside', {
            classes: `pm-sidebar ${is_collapsed ? 'pm-collapsed' : ''}`.trim(),
        }, [
            toggle_btn,
            c('div', { classes: 'pm-brand' }, [
                c('div', { classes: 'pm-brand-logo', text: 'PM' }),
                c('div', { classes: 'pm-brand-text', text: 'Patient Mapper' }),
            ]),
            c('div', { classes: 'pm-user-box' }, [
                c('div', { classes: 'pm-user-row' }, [
                    this.user_avatar_el,
                    c('div', { classes: 'pm-user-info' }, [
                        this.user_name_el,
                        c('div', { classes: 'pm-status-row' }, [
                            this.status_dot_el,
                            this.status_text_el,
                        ]),
                    ]),
                ]),
                c('div', { classes: 'pm-user-box-extra' }, [sync_btn]),
                c('div', { classes: 'pm-domain-box pm-user-box-extra' }, [
                    c('label', { classes: 'pm-label', text: 'Target Domain' }),
                    this.domain_select,
                ]),
            ]),
            c('nav', { classes: 'pm-nav' }, [
                nav_all,
                nav_my,
                c('div', { classes: 'pm-subnav-wrap' }, [
                    this.accordion_list_el,
                    new_list_btn,
                    import_file_btn,
                    import_cloud_btn,
                ]),
                nav_settings,
                this.nav_beacon_btn,
            ]),
        ])

        toggle_btn.addEventListener('click', async () => {
            is_collapsed = !is_collapsed
            sidebar.classList.toggle('pm-collapsed', is_collapsed)
            await this.engine.drivers[SatinDriver.PatientMapperSettings].update({
                is_sidebar_collapsed: is_collapsed,
            })
        })

        return sidebar
    }

    private build_all_patients_view(): HTMLDivElement {
        const c = create_element
        const lookup_container = c('div', { classes: 'pm-card' }) as HTMLDivElement
        this.search_results_el = c('div', { classes: 'pm-results-wrap' }) as HTMLDivElement

        this.lookup_ui = new PatientLookupUI(lookup_container, (payload, doc_groups, room_groups) => {
            this.handle_search(payload, doc_groups, room_groups)
        })

        return c('div', { classes: 'pm-view' }, [
            c('div', { classes: 'pm-page-header' }, [
                c('h2', { classes: 'pm-page-title', text: 'All Patients Lookup' }),
                c('p', { classes: 'pm-page-sub', text: 'Search RSUD Soediran visits by MRN, name, ward, or preset.' }),
            ]),
            lookup_container,
            this.search_results_el,
        ]) as HTMLDivElement
    }

    private build_settings_view(): HTMLDivElement {
        const c = create_element
        const pm_s = this.get_pm_settings()

        const view_mode_sel = c('select', { classes: 'pm-select' }, [
            c('option', { attrs: { value: 'full', ...(pm_s.my_patients_view_mode === 'full' ? { selected: 'true' } : {}) }, text: 'Full Card (with Dx)' }),
            c('option', { attrs: { value: 'compact', ...(pm_s.my_patients_view_mode === 'compact' ? { selected: 'true' } : {}) }, text: 'Compact Card' }),
        ]) as HTMLSelectElement
        view_mode_sel.addEventListener('change', async () => {
            await this.engine.drivers[SatinDriver.PatientMapperSettings].update({
                my_patients_view_mode: view_mode_sel.value as MyPatientsViewMode,
            })
            this.my_patients_ui?.set_view_mode(view_mode_sel.value as MyPatientsViewMode)
        })

        const role_sel = c('select', { classes: 'pm-select' }, [
            c('option', { attrs: { value: 'mine', ...(pm_s.note_default_role === 'mine' ? { selected: 'true' } : {}) }, text: 'My Notes' }),
            c('option', { attrs: { value: 'all', ...(pm_s.note_default_role === 'all' ? { selected: 'true' } : {}) }, text: 'All Roles' }),
            c('option', { attrs: { value: 'doctor', ...(pm_s.note_default_role === 'doctor' ? { selected: 'true' } : {}) }, text: 'Doctors' }),
            c('option', { attrs: { value: 'nurse', ...(pm_s.note_default_role === 'nurse' ? { selected: 'true' } : {}) }, text: 'Nurses' }),
        ]) as HTMLSelectElement
        role_sel.addEventListener('change', async () => {
            await this.engine.drivers[SatinDriver.PatientMapperSettings].update({
                note_default_role: role_sel.value as NoteRoleFilter,
            })
        })

        const day_sel = c('select', { classes: 'pm-select' }, [
            c('option', { attrs: { value: 'today', ...(pm_s.note_default_day === 'today' ? { selected: 'true' } : {}) }, text: 'Today' }),
            c('option', { attrs: { value: 'yesterday', ...(pm_s.note_default_day === 'yesterday' ? { selected: 'true' } : {}) }, text: 'Yesterday' }),
            c('option', { attrs: { value: 'all', ...(pm_s.note_default_day === 'all' ? { selected: 'true' } : {}) }, text: 'All Days' }),
        ]) as HTMLSelectElement
        day_sel.addEventListener('change', async () => {
            await this.engine.drivers[SatinDriver.PatientMapperSettings].update({
                note_default_day: day_sel.value as NoteDayFilter,
            })
        })

        const dev_chk = c('input', {
            attrs: { type: 'checkbox', ...(pm_s.dev_mode ? { checked: 'true' } : {}) },
        }) as HTMLInputElement
        dev_chk.addEventListener('change', async () => {
            const enabled = dev_chk.checked
            await this.engine.drivers[SatinDriver.PatientMapperSettings].update({ dev_mode: enabled })
            this.nav_beacon_btn.classList.toggle('pm-hidden', !enabled)
            if (enabled) PmBeacon.init()
        })

        return c('div', { classes: 'pm-view pm-hidden' }, [
            c('div', { classes: 'pm-page-header' }, [
                c('h2', { classes: 'pm-page-title', text: 'Patient Mapper Settings' }),
            ]),
            c('div', { classes: 'pm-card pm-settings-card' }, [
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'My Patients View Mode' }),
                    view_mode_sel,
                ]),
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'Default CPPT Role Filter' }),
                    role_sel,
                ]),
                c('div', { classes: 'pm-field' }, [
                    c('label', { classes: 'pm-label', text: 'Default CPPT Day Filter' }),
                    day_sel,
                ]),
                c('label', { classes: 'pm-checkbox-row' }, [
                    dev_chk,
                    c('span', { text: 'Enable Developer Mode (Beacon Debug Console)' }),
                ]),
            ]),
        ]) as HTMLDivElement
    }

    private build_beacon_view(): HTMLDivElement {
        const c = create_element
        const output_el = c('div', { classes: 'pm-beacon-output' }) as HTMLDivElement

        const refresh_btn = c('button', {
            classes: 'pm-btn pm-btn-secondary pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Refresh Logs',
        })
        refresh_btn.addEventListener('click', () => PmBeacon.render(output_el))

        const clear_btn = c('button', {
            classes: 'pm-btn pm-btn-danger pm-btn-sm',
            attrs: { type: 'button' },
            text: 'Clear Logs',
        })
        clear_btn.addEventListener('click', () => {
            PmBeacon.clear()
            PmBeacon.render(output_el)
        })

        return c('div', { classes: 'pm-view pm-hidden' }, [
            c('div', { classes: 'pm-page-header pm-header-row' }, [
                c('h2', { classes: 'pm-page-title', text: 'Beacon Debug Console' }),
                c('div', { classes: 'pm-btn-group' }, [refresh_btn, clear_btn]),
            ]),
            output_el,
        ]) as HTMLDivElement
    }

    toggle_overlay(open?: boolean): void {
        this.is_open = open !== undefined ? open : !this.is_open
        if (this.is_open) {
            this.overlay_el.style.display = ''
        }
        this.overlay_el.classList.toggle('pm-hidden', !this.is_open)
        if (this.is_open && !this.current_user) {
            this.sync_user_session()
        }
    }

    private switch_view(view: ActiveView): void {
        this.active_view = view
        this.nav_buttons.forEach((btn, key) => {
            btn.classList.toggle('pm-active', key === view)
        })

        this.view_all_el.classList.toggle('pm-hidden', view !== 'all_patients')
        this.view_my_el.classList.toggle('pm-hidden', view !== 'my_patients')
        this.view_settings_el.classList.toggle('pm-hidden', view !== 'settings')
        this.view_beacon_el.classList.toggle('pm-hidden', view !== 'beacon')

        if (view === 'my_patients') {
            this.render_active_my_patients()
        } else if (view === 'beacon') {
            const out = this.view_beacon_el.querySelector('.pm-beacon-output') as HTMLElement
            PmBeacon.render(out)
        }
    }

    private async sync_user_session(btn?: HTMLButtonElement): Promise<void> {
        if (btn) {
            btn.disabled = true
            btn.textContent = 'Syncing...'
        }
        this.status_text_el.textContent = 'Connecting...'
        try {
            const user = await this.api.sync_user_data()
            this.current_user = user
            this.user_name_el.textContent = user.display_name
            this.user_avatar_el.textContent = user.display_name.slice(0, 2).toUpperCase()
            this.status_dot_el.classList.add('pm-online')
            this.status_text_el.textContent = `Connected (${user.username})`
        } catch (err: any) {
            Log.warn('Session sync failed:', err)
            this.status_dot_el.classList.remove('pm-online')
            this.status_text_el.textContent = 'Disconnected'
        } finally {
            if (btn) {
                btn.disabled = false
                btn.textContent = 'Refresh Session'
            }
        }
    }

    private async handle_search(
        payload: FetchSearchPayload,
        doc_groups: string[][],
        room_groups: string[][]
    ): Promise<void> {
        const eff_docs = doc_groups.length > 0 ? doc_groups : [[]]
        const eff_rooms = room_groups.length > 0 ? room_groups : [[]]

        this.lookup_ui.set_loading(true)
        this.search_results_el.innerHTML = '<div class="pm-empty">Searching SIMGOS...</div>'
        this.selected_search_ids.clear()

        try {
            const raw_results = await this.api.handle_fetch(payload, eff_docs, eff_rooms)
            this.search_results = PatientList.filter_duplicates(raw_results)
            this.render_search_results()
        } catch (err: any) {
            this.search_results_el.innerHTML = `<div class="pm-error">Search failed: ${pm_utils.escape_html(err?.message || 'Unknown error')}</div>`
        } finally {
            this.lookup_ui.set_loading(false)
        }
    }

    private render_search_results(): void {
        const c = create_element
        this.search_results_el.innerHTML = ''

        if (this.search_results.length === 0) {
            this.search_results_el.innerHTML = '<div class="pm-empty">No patients found.</div>'
            return
        }

        const add_selected_btn = c('button', {
            classes: 'pm-btn pm-btn-primary pm-btn-sm',
            attrs: { type: 'button' },
            text: `Add Selected (${this.selected_search_ids.size}) to List`,
        })
        add_selected_btn.addEventListener('click', () => this.prompt_add_selected_to_list())

        const select_all_chk = c('input', {
            attrs: { type: 'checkbox' },
        }) as HTMLInputElement
        select_all_chk.checked = this.selected_search_ids.size === this.search_results.length
        select_all_chk.addEventListener('change', () => {
            this.selected_search_ids.clear()
            if (select_all_chk.checked) {
                this.search_results.forEach(p => this.selected_search_ids.add(p.id))
            }
            this.render_search_results()
        })

        const toolbar = c('div', { classes: 'pm-results-toolbar' }, [
            c('label', { classes: 'pm-checkbox-row' }, [
                select_all_chk,
                c('span', { text: `Found ${this.search_results.length} patient(s)` }),
            ]),
            add_selected_btn,
        ])

        const rows = this.search_results.map(p => {
            const ui = p.get_ui_display_data()
            const room_name = SoediranLookupHelper.get_room_name(p.room_id)
            const doc_name = SoediranLookupHelper.get_doctor_name(p.doc_id)

            const chk = c('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement
            chk.checked = this.selected_search_ids.has(p.id)
            chk.addEventListener('change', () => {
                if (chk.checked) this.selected_search_ids.add(p.id)
                else this.selected_search_ids.delete(p.id)
                add_selected_btn.textContent = `Add Selected (${this.selected_search_ids.size}) to List`
            })

            const copy_btn = c('button', {
                classes: 'pm-btn pm-btn-secondary pm-btn-xs',
                attrs: { type: 'button' },
                text: 'Copy',
            })
            copy_btn.addEventListener('click', () => pm_utils.copy_to_clipboard(p.to_clipboard_string(), copy_btn))

            const notes_btn = c('button', {
                classes: 'pm-btn pm-btn-primary pm-btn-xs',
                attrs: { type: 'button' },
                text: 'CPPT',
            })
            notes_btn.addEventListener('click', () => this.notes_panel.open(p))

            return c('div', { classes: 'pm-result-row' }, [
                chk,
                c('div', { classes: 'pm-result-info' }, [
                    c('div', { classes: 'pm-result-title' }, [
                        c('span', { classes: 'pm-bed-badge', text: ui.bed_name }),
                        c('strong', { text: ui.name }),
                        c('span', { classes: 'pm-badge pm-badge-slate', text: `MRN: ${ui.mrn}` }),
                    ]),
                    c('div', { classes: 'pm-result-sub', text: `${room_name} • ${doc_name} • ${ui.dx}` }),
                ]),
                c('div', { classes: 'pm-btn-group' }, [copy_btn, notes_btn]),
            ])
        })

        this.search_results_el.append(toolbar, c('div', { classes: 'pm-results-list' }, rows))
    }

    private render_sidebar_lists(): void {
        const c = create_element
        this.accordion_list_el.innerHTML = ''
        const total_patients = this.lists.reduce((sum, l) => sum + l.patients.length, 0)
        this.my_patients_badge.textContent = String(total_patients)

        this.lists.forEach(list => {
            const is_active = this.active_view === 'my_patients' && this.active_list_id === list.id
            const btn = c('button', {
                classes: `pm-subnav-item ${is_active ? 'pm-active' : ''}`,
                attrs: { type: 'button' },
            }, [
                c('span', { classes: 'pm-truncate', text: list.name }),
                c('span', { classes: 'pm-badge pm-badge-slate', text: String(list.patients.length) }),
            ])
            btn.addEventListener('click', () => {
                this.active_list_id = list.id
                this.switch_view('my_patients')
                this.render_sidebar_lists()
            })
            this.accordion_list_el.appendChild(btn)
        })
    }

    private render_active_my_patients(): void {
        this.view_my_el.innerHTML = ''
        const list = this.lists.find(l => l.id === this.active_list_id) || this.lists[0]
        if (!list) {
            this.view_my_el.innerHTML = '<div class="pm-empty">No patient lists yet. Click "+ New List" in the sidebar to create one.</div>'
            return
        }
        this.active_list_id = list.id
        this.my_patients_ui = new MyPatientsUI(
            this.view_my_el,
            list,
            this.api,
            this.get_pm_settings().my_patients_view_mode,
            this.swal,
            {
                on_save_lists: () => this.save_lists(),
                on_open_notes: (patient) => this.notes_panel.open(patient),
                on_rename_list: async (target_list) => {
                    const { value: new_name } = await this.swal.fire({
                        title: 'Rename List',
                        input: 'text',
                        inputValue: target_list.name,
                        showCancelButton: true,
                    })
                    if (new_name && new_name.trim()) {
                        target_list.name = new_name.trim()
                        await this.save_lists()
                        this.render_active_my_patients()
                    }
                },
                on_delete_list: async (target_list) => {
                    const res = await this.swal.fire({
                        title: `Delete "${target_list.name}"?`,
                        text: 'This action cannot be undone.',
                        icon: 'warning',
                        showCancelButton: true,
                        confirmButtonText: 'Delete',
                    })
                    if (res.isConfirmed) {
                        this.lists = this.lists.filter(l => l.id !== target_list.id)
                        this.active_list_id = this.lists[0]?.id || null
                        await this.save_lists()
                        this.render_active_my_patients()
                    }
                },
            }
        )
    }

    private async prompt_create_list(): Promise<void> {
        // const { value: name } = await this.swal.fire({
        //     title: 'Create New Patient List',
        //     input: 'text',
        //     inputPlaceholder: 'Ex: Bangsal Melati / Jaga Malam',
        //     showCancelButton: true,
        //     confirmButtonText: 'Create',
        // })
        // if (!name || !name.trim()) return
        let name = 'New List'

        const new_list = new PatientList({ name: name.trim() })
        this.lists.push(new_list)
        this.active_list_id = new_list.id
        await this.save_lists()
        this.switch_view('my_patients')
    }

    private show_loading_swal(title: string): void {
        this.swal.fire({
            title,
            allowOutsideClick: false,
            allowEscapeKey: false,
            showCloseButton: false,
            showConfirmButton: false,
            didOpen: () => this.swal.showLoading(),
        })
    }

    private show_timed_swal(icon: 'success' | 'error' | 'info', title: string, text?: string): void {
        this.swal.fire({
            icon,
            title,
            ...(text ? { text } : {}),
            showCloseButton: false,
            showConfirmButton: false,
            timer: icon === 'error' ? 2500 : 1200,
            timerProgressBar: true,
        })
    }

    private async prompt_add_selected_to_list(): Promise<void> {
        if (this.selected_search_ids.size === 0) {
            this.show_timed_swal('info', 'No Selection', 'Select at least one patient first.')
            return
        }

        if (this.lists.length === 0) {
            await this.prompt_create_list()
            if (this.lists.length === 0) return
        }

        const default_id = this.active_list_id || this.lists[0].id
        const list_items_html = this.lists.map(l => {
            const safe_id = pm_utils.escape_html(l.id)
            const safe_name = pm_utils.escape_html(l.name)
            const count = l.patients.length
            const checked_attr = l.id === default_id ? 'checked' : ''
            const last_up = pm_utils.escape_html(PatientList.get_last_updated_text(l))
            return `
                <label class="pm-cloud-item pm-cloud-active">
                    <div class="pm-cloud-left">
                        <input type="radio" name="pm-swal-list-select" value="${safe_id}" ${checked_attr} />
                        <div>
                            <div class="pm-cloud-name">${safe_name}</div>
                            <div class="pm-cloud-meta">${last_up}</div>
                        </div>
                    </div>
                    <span class="pm-badge pm-badge-blue">${count} record${count === 1 ? '' : 's'}</span>
                </label>
            `
        }).join('')

        const { value: target_list_id } = await this.swal.fire({
            title: `Add ${this.selected_search_ids.size} Patient(s) to List`,
            html: `<div class="pm-cloud-list">${list_items_html}</div>`,
            showCancelButton: true,
            confirmButtonText: 'Add',
            preConfirm: () => {
                const checked = this.modal_root.querySelector('input[name="pm-swal-list-select"]:checked') as HTMLInputElement | null
                if (!checked) {
                    this.swal.showValidationMessage('Please select a target list.')
                    return false
                }
                return checked.value
            },
        })

        if (!target_list_id) return
        const target_list = this.lists.find(l => l.id === target_list_id)
        if (!target_list) return

        this.show_loading_swal('Adding patients...')
        let added = 0
        this.search_results.forEach(p => {
            if (this.selected_search_ids.has(p.id) && !target_list.find_duplicate(p)) {
                target_list.add_patient(p.to_json() as PatientData)
                added++
            }
        })

        await this.save_lists()
        this.show_timed_swal('success', `Added ${added} patient(s) to "${target_list.name}"`)
    }

    private async handle_import_file(): Promise<void> {
        try {
            const imported = await PatientList.load_from_device()
            this.show_loading_swal('Importing list...')
            this.lists.push(imported)
            this.active_list_id = imported.id
            await this.save_lists()
            this.switch_view('my_patients')
            this.show_timed_swal('success', `Loaded "${imported.name}" (${imported.patients.length} patients)`)
        } catch (err: any) {
            if (err?.message !== 'File selection cancelled') {
                this.show_timed_swal('error', 'Import Failed', err?.message || 'Invalid file.')
            }
        }
    }

    private async handle_import_cloud(): Promise<void> {
        this.show_loading_swal('Fetching cloud backups...')
        try {
            const preview_map = await PmFirebaseVault.download('previewlist') || {}
            const keys = Object.keys(preview_map).sort((a, b) => Number(b) - Number(a))

            if (keys.length === 0) {
                this.show_timed_swal('info', 'No Backups Found', 'There are no active cloud backups available for retrieval.')
                return
            }

            const now = Date.now()
            const one_day_ms = 24 * 60 * 60 * 1000
            const two_days_ms = 2 * 24 * 60 * 60 * 1000
            const options_html: string[] = []
            const targeted_deletions: Promise<void>[] = []
            let last_date_header = ''

            keys.forEach(timestamp_key => {
                const upload_time = parseInt(timestamp_key, 10)
                const expiration_time = upload_time + one_day_ms
                const time_left_ms = expiration_time - now
                const is_expired = time_left_ms <= 0
                const meta = preview_map[timestamp_key]

                const upload_date = new Date(upload_time)
                const date_header = upload_date.toLocaleDateString('en-GB', {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                })

                if (date_header !== last_date_header) {
                    last_date_header = date_header
                    options_html.push(`<div class="pm-cloud-date-header">${pm_utils.escape_html(date_header)}</div>`)
                }

                const time_label = upload_date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
                const record_count = Number(meta?.count) || 0
                const records_label = `${record_count} record${record_count === 1 ? '' : 's'}`
                const safe_name = pm_utils.escape_html(String(meta?.name || 'Untitled'))

                if (is_expired) {
                    options_html.push(`
                        <div class="pm-cloud-item pm-cloud-expired">
                            <div>
                                <div class="pm-cloud-name pm-line-through">${safe_name}</div>
                                <div class="pm-cloud-meta">${time_label} | ${records_label}</div>
                            </div>
                            <span class="pm-badge pm-badge-red">Expired</span>
                        </div>
                    `)
                } else {
                    const countdown = pm_utils.format_compact_countdown(time_left_ms)
                    options_html.push(`
                        <label class="pm-cloud-item pm-cloud-active">
                            <div class="pm-cloud-left">
                                <input type="radio" name="pm-swal-cloud-select" value="${pm_utils.escape_html(String(meta?.id || ''))}" />
                                <div>
                                    <div class="pm-cloud-name">${safe_name}</div>
                                    <div class="pm-cloud-meta">${time_label} | ${records_label}</div>
                                </div>
                            </div>
                            <span class="pm-badge pm-badge-amber">Expires in ${countdown}</span>
                        </label>
                    `)
                }

                if ((now - upload_time) >= two_days_ms) {
                    targeted_deletions.push(PmFirebaseVault.discard(`previewlist/${timestamp_key}`))
                    if (meta?.id) {
                        targeted_deletions.push(PmFirebaseVault.discard(`getlist/${meta.id}`))
                    }
                }
            })

            if (targeted_deletions.length > 0) {
                Promise.all(targeted_deletions).catch(err => Log.error('Cloud cleanup failed:', err))
            }

            const { value: selected_id } = await this.swal.fire({
                title: 'Select Cloud Backup',
                html: `<div class="pm-cloud-list">${options_html.join('')}</div>`,
                showCancelButton: true,
                confirmButtonText: 'Download & Sync',
                preConfirm: () => {
                    const checked = this.modal_root.querySelector('input[name="pm-swal-cloud-select"]:checked') as HTMLInputElement | null
                    if (!checked) {
                        this.swal.showValidationMessage('Please select an active backup.')
                        return false
                    }
                    return checked.value
                },
            })
            if (!selected_id) return

            this.show_loading_swal('Downloading from cloud...')
            const imported = await PatientList.load_from_cloud(selected_id)
            this.lists.push(imported)
            this.active_list_id = imported.id
            await this.save_lists()
            this.switch_view('my_patients')
            this.show_timed_swal('success', `Loaded "${imported.name}" from cloud`)
        } catch (err: any) {
            this.show_timed_swal('error', 'Cloud Import Failed', err?.message || 'Failed to download.')
        }
    }

    private reveal_when_styled(launch_btn: HTMLElement): void {
        const max_wait_ms = 2000
        const start = performance.now()

        const check = () => {
            const computed = getComputedStyle(launch_btn)
            const is_css_ready = computed.position === 'fixed'

            if (is_css_ready || performance.now() - start > max_wait_ms) {
                this.root_el.style.visibility = ''
                this.root_el.style.opacity = ''
                return
            }
            requestAnimationFrame(check)
        }

        requestAnimationFrame(check)
    }
}
