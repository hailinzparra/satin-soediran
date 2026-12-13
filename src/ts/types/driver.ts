import { VaultDriver } from '../utils/vault'
import { SatinSessionData } from './api/base'
import { DrugPriceData } from './functions/drug-price'
import { EMRManagerConfigData } from './functions/emr-manager'
import { SatinPersistentData } from './persistent'
import { SatinPopupSettingsData, SatinSettingsData } from './settings'
import { SatinTempData } from './temp'
import { PatientMapperListsData, PatientMapperSettingsData } from './functions/patient-mapper'

export enum SatinDriver {
    Temp = 'satin_temp',
    Session = 'satin_session',
    Settings = 'satin_settings',
    Persistent = 'satin_persistent',
    PopupSettings = 'satin_popup_settings',
    NewDrugPrices = 'satin_new_drug_prices',
    EMRManagerNewData = 'satin_emr_manager_new_data',
    PatientMapperLists = 'satin_pm_lists',
    PatientMapperSettings = 'satin_pm_settings',
}

interface SatinDriversMap {
    [SatinDriver.Temp]: VaultDriver<SatinTempData>
    [SatinDriver.Session]: VaultDriver<SatinSessionData>
    [SatinDriver.Settings]: VaultDriver<SatinSettingsData>
    [SatinDriver.Persistent]: VaultDriver<SatinPersistentData>
    [SatinDriver.PopupSettings]: VaultDriver<SatinPopupSettingsData>
    [SatinDriver.NewDrugPrices]: VaultDriver<DrugPriceData>
    [SatinDriver.EMRManagerNewData]: VaultDriver<EMRManagerConfigData['new_data']>
    [SatinDriver.PatientMapperLists]: VaultDriver<PatientMapperListsData>
    [SatinDriver.PatientMapperSettings]: VaultDriver<PatientMapperSettingsData>
}

export type SatinDriversContainer = SatinDriversMap
