import React, { useState } from 'react';
import { AppState, PanelType } from '../../../types';
import TopicAutocompleteInput from '../../TopicAutocompleteInput';
import DriverTagSelector from '../../DriverTagSelector';
import TagAutocompleteInput from '../../TagAutocompleteInput';

interface PanelDataSourceSectionProps {
  formData: any;
  setFormData: React.Dispatch<React.SetStateAction<any>>;
  dataSourceMode: 'mqtt' | 'driver';
  setDataSourceMode: (mode: 'mqtt' | 'driver') => void;
  appState?: AppState;
  handleChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
  isActionable: boolean;
  isStaticText: boolean;
  isClock: boolean;
  isScreenJump: boolean;
  isLineGraph: boolean;
  isShape?: boolean;
  isImage?: boolean;
}

export const PanelDataSourceSection: React.FC<PanelDataSourceSectionProps> = ({
  formData,
  setFormData,
  dataSourceMode,
  setDataSourceMode,
  appState,
  handleChange,
  isActionable,
  isStaticText,
  isClock,
  isScreenJump,
  isLineGraph,
  isShape = false,
  isImage = false
}) => {
  const [isJsonExpanded, setIsJsonExpanded] = useState<boolean>(!!formData.isJSONPayload || !!formData.publishPattern);

  if (isStaticText || isClock || isScreenJump || isShape) return null;

  const isWritableType = [
    'button', 'switch', 'slider', 'combo_box', 'radio_buttons', 'text_input', 'color_picker', 'date_picker', 'multi_state'
  ].includes(formData.type);

  return (
    <div className="space-y-4">
      {/* ─── DATA SOURCE TOGGLE ─────────────────────────────── */}
      <div className="space-y-3">
        <div>
          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
            Data Source
          </label>
          <div className="flex bg-slate-800 border border-slate-700 rounded-xl p-1 space-x-1">
            <button
              type="button"
              onClick={() => {
                setDataSourceMode('mqtt');
                setFormData((prev: any) => ({ ...prev, dataSourceMode: 'mqtt' }));
              }}
              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                dataSourceMode === 'mqtt'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fas fa-rss mr-1.5 text-[10px]"></i>MQTT
            </button>
            <button
              type="button"
              onClick={() => {
                setDataSourceMode('driver');
                setFormData((prev: any) => ({ ...prev, dataSourceMode: 'driver' }));
              }}
              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                dataSourceMode === 'driver'
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fas fa-microchip mr-1.5 text-[10px]"></i>Driver Tag
            </button>
          </div>
        </div>

        {/* Driver Tag selectors (supported for single-tag and Line Graph primary tag) */}
        {dataSourceMode === 'driver' && (
          <div className="space-y-3 bg-violet-500/5 border border-violet-500/20 rounded-xl p-3">
            <DriverTagSelector
              appState={appState!}
              selectedTagId={formData.driverTagId}
              onChange={(tagId) => setFormData((prev: any) => ({ ...prev, driverTagId: tagId }))}
              label={isLineGraph ? 'PRIMARY READ TAG (Fallback / Single Pen)' : 'READ TAG (Data Source)'}
              placeholder="Select a driver tag..."
            />
            {isWritableType && (
              <DriverTagSelector
                appState={appState!}
                selectedTagId={formData.driverWriteTagId}
                onChange={(tagId) => setFormData((prev: any) => ({ ...prev, driverWriteTagId: tagId }))}
                label="WRITE TAG (Command Output)"
                placeholder="Select write tag (optional)..."
              />
            )}
            {(!appState?.driverTags || appState.driverTags.length === 0) && (
              <p className="text-[10px] text-violet-400/70 text-center">
                <i className="fas fa-info-circle mr-1"></i>
                Go to <strong>Data Driver Settings → Driver Tag Manager</strong> to configure driver tags first.
              </p>
            )}
          </div>
        )}
      </div>

      {/* MQTT Topic & QoS Configuration */}
      {dataSourceMode === 'mqtt' && (
        <>
          <div className={`grid grid-cols-1 ${isActionable ? 'sm:grid-cols-2' : ''} gap-4`}>
            <TopicAutocompleteInput
              name="topic"
              label="MQTT Subscribe Topic (Read)"
              direction="subscribe"
              value={formData.topic || ''}
              onChange={(val) => setFormData((prev: any) => ({ ...prev, topic: val }))}
              appState={appState}
              placeholder="e.g. myfactory123/v1/jay/sub"
            />

            {isActionable && (
              <TopicAutocompleteInput
                name="publishTopic"
                label="MQTT Publish Topic (Write)"
                direction="publish"
                value={formData.publishTopic || ''}
                onChange={(val) => setFormData((prev: any) => ({ ...prev, publishTopic: val }))}
                appState={appState}
                isPublishTopic
                placeholder="Defaults to subscribe topic if blank"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label htmlFor="disablePrefix" className="flex items-center space-x-2.5 text-xs text-gray-300 cursor-pointer select-none">
              <input
                type="checkbox"
                id="disablePrefix"
                name="disableDashboardPrefix"
                checked={formData.disableDashboardPrefix || false}
                onChange={handleChange}
                className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
              />
              <span>Disable dashboard topic prefix</span>
            </label>

            <div className="flex items-center space-x-2 bg-slate-900/80 px-2.5 py-1.5 rounded-lg border border-slate-800">
              <span className="text-gray-400 text-[11px] font-semibold">MQTT QoS:</span>
              <select
                name="qos"
                value={formData.qos ?? 0}
                onChange={(e) => setFormData((prev: any) => ({ ...prev, qos: Number(e.target.value) as 0 | 1 | 2 }))}
                className="bg-[#1a1a1a] text-white border border-gray-700 outline-none rounded px-1.5 py-0.5 text-xs font-mono cursor-pointer"
              >
                <option value={0}>QoS 0</option>
                <option value={1}>QoS 1</option>
                <option value={2}>QoS 2</option>
              </select>
            </div>
          </div>

          {/* JSONPath Payload Parser & Publish Pattern */}
          {!isImage && !isLineGraph && (
            <div className="bg-[#141414] rounded-xl border border-gray-800 overflow-hidden transition-all">
              <button
                type="button"
                onClick={() => setIsJsonExpanded(!isJsonExpanded)}
                className="w-full p-3 flex items-center justify-between cursor-pointer select-none hover:bg-white/5 transition-colors"
              >
                <div className="flex items-center space-x-2">
                  <i className={`fas fa-chevron-${isJsonExpanded ? 'down' : 'right'} text-amber-400 text-xs transition-transform duration-200`}></i>
                  <i className="fas fa-code text-xs text-amber-500"></i>
                  <span className="text-xs text-gray-300 font-medium">JSONPath Payload Extraction &amp; Outbound Pattern</span>
                </div>
                {formData.isJSONPayload && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    JSON Active
                  </span>
                )}
              </button>

              {isJsonExpanded && (
                <div className="p-3.5 pt-2 space-y-3 border-t border-gray-800/80">
                  <label htmlFor="isJSONPayload" className="flex items-center space-x-2.5 text-xs text-gray-300 font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="isJSONPayload"
                      name="isJSONPayload"
                      checked={formData.isJSONPayload || false}
                      onChange={handleChange}
                      className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                    />
                    <span>Payload is JSON Data / Extract using JSONPath</span>
                  </label>

                  {formData.isJSONPayload && (
                    <div className="space-y-2">
                      <TagAutocompleteInput
                        name="jsonPath"
                        label="JSONPath Query (Read Tag for Incoming Subscriptions)"
                        tagType="read"
                        value={formData.jsonPath || ''}
                        onChange={(val) => setFormData((prev: any) => ({ ...prev, jsonPath: val, isJSONPayload: true }))}
                        appState={appState}
                        placeholder="e.g. $.d.sensor_val[0] or $.temperature"
                      />
                      <div className="text-[11px] text-gray-400 bg-gray-900/90 p-2.5 rounded-lg border border-gray-800/80 space-y-1">
                        <p className="text-gray-300 font-mono text-[10px] bg-black/40 px-2 py-1 rounded">
                          {`{"ID":"...", "d":{"sensor_val":[65]}}`}
                        </p>
                        <p className="text-[10.5px]">
                          Extract array index: <code className="text-amber-300 font-mono">$.d.sensor_val[0]</code> → <code className="text-emerald-400 font-bold">65</code>
                        </p>
                      </div>
                    </div>
                  )}

                  {isActionable && (
                    <div className="space-y-2 pt-2 border-t border-gray-800/60">
                      <TagAutocompleteInput
                        name="publishPattern"
                        label="JSON Pattern for Publish (Outbound Wrapper)"
                        tagType="write"
                        value={formData.publishPattern || ''}
                        onChange={(val) => setFormData((prev: any) => ({ ...prev, publishPattern: val }))}
                        appState={appState}
                        placeholder='e.g. { "d": { "sensor_val": [<payload>] } }'
                      />
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[10px] text-gray-400 font-medium mr-1">Presets:</span>
                        <button
                          type="button"
                          onClick={() => setFormData((prev: any) => ({ ...prev, publishPattern: '{ "d": { "sensor_val": [<payload>] } }' }))}
                          className="px-2 py-0.5 bg-sky-500/10 border border-sky-500/30 text-sky-300 rounded text-[10px] font-mono hover:bg-sky-500/20 cursor-pointer"
                        >
                          {`{ "d": { "sensor_val": [<payload>] } }`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setFormData((prev: any) => ({ ...prev, publishPattern: '{ "value": <payload> }' }))}
                          className="px-2 py-0.5 bg-slate-800 border border-slate-700 text-slate-300 rounded text-[10px] font-mono hover:bg-slate-700 cursor-pointer"
                        >
                          {`{ "value": <payload> }`}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
