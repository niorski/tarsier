import React from 'react';
import { COPY } from '../copy';
import { Ext, MUTED, Section } from './parts';

const Item: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <li className="hc-subtle-box rounded-xl p-3">
    <div className="font-bold">{title}</div>
    <div className="mt-0.5 flex flex-col gap-1 text-xs leading-relaxed">{children}</div>
  </li>
);

export const SourcesSection: React.FC = () => (
  <Section id={COPY.about.toc.sources.id} title={COPY.about.toc.sources.title}>
    <ul className="m-0 list-none space-y-2 p-0">
      <Item title="Weather forecast">
        <p className="m-0">
          Hourly temperature, humidity, wind, cloud and sunshine from the ECMWF global weather model
          (points roughly 9 km apart), served by <Ext href="https://open-meteo.com/">Open-Meteo</Ext>{' '}
          (CC BY 4.0).
        </p>
        <p className="m-0">
          <Ext href="https://open-meteo.com/en/docs/ecmwf-api">Open-Meteo&rsquo;s ECMWF model page</Ext>
          {' · '}
          <Ext href="https://open-meteo.com/en/docs/ensemble-api">Ensemble page</Ext>
          {' · '}
          <Ext href="https://www.ecmwf.int/">ECMWF</Ext>
        </p>
        <p className="m-0">How sure the forecast is comes from ECMWF&rsquo;s 51-run ensemble.</p>
      </Item>
      <Item title="Correction for Metro Manila">
        <p className="m-0" id="hc-about-correction">
          The forecast does not match what Metro Manila&rsquo;s weather stations measure. It reads too
          cool and dry, most of all at the airport, and at night its wind can be twice what Science
          Garden measures. So we correct air
          temperature, humidity and wind together, separately for each three hours of the day and each
          month, at the airport and at Science Garden. Places in between get a blend. On past days that
          were not used to work this out, it brought UTCI closer to both stations, day and night, in the
          sun and in the shade.
        </p>
        <p className="m-0">
          The airport part can follow the latest two weeks of readings. The latest airport
          reading is in the key, under &ldquo;More&rdquo;. If it cannot be fetched, last year&rsquo;s
          amounts are used. Science Garden has no public live reading, so its part is always from past years.
        </p>
      </Item>
      <Item title="Station readings and margin of error">
        <p className="m-0">
          Our own comparison of past forecasts (ECMWF through Open-Meteo, CC BY 4.0) with station
          readings (
          <Ext href="https://www.ncei.noaa.gov/products/global-historical-climatology-network-hourly">
            NOAA hourly station archive
          </Ext>
          ). &ldquo;Usual&rdquo; comes from the same stations, 2016 to 2025. The latest airport readings come
          from the <Ext href="https://aviationweather.gov/">US Aviation Weather Center</Ext>. The method and
          full table are{' '}
          <Ext href="https://github.com/niorski/tarsier/blob/main/docs/08-forecast-margin.md">published with the code</Ext>.
        </p>
      </Item>
      <Item title="Maps, buildings, water and roads">
        <p className="m-0">
          Street map and building shapes from{' '}
          <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</Ext>{' '}
          (Open Database License, ODbL), served by{' '}
          <Ext href="https://openfreemap.org/">OpenFreeMap</Ext>. Our land grid is partly built from
          this data, so it is shared under the same licence.
        </p>
        <p className="m-0">
          Backup map tiles: <Ext href="https://carto.com/attribution/">CARTO</Ext>. Satellite picture
          map style:{' '}
          <Ext href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9">
            Esri World Imagery
          </Ext>{' '}
          (Esri and its imagery providers).
        </p>
      </Item>
      <Item title="Green space outlines and names">
        <p className="m-0">
          From <Ext href="https://overturemaps.org/">Overture Maps</Ext>, built from OpenStreetMap
          (ODbL).{' '}
          <Ext href="https://docs.overturemaps.org/attribution/">Overture attribution and licences</Ext>
        </p>
      </Item>
      <Item title="Trees in the green spaces">
        <p className="m-0">
          Positions and heights are estimated from the{' '}
          <Ext href="https://registry.opendata.aws/dataforgood-fb-forestsv2/">
            canopy height maps by Meta and the World Resources Institute
          </Ext>{' '}
          (CC BY 4.0, source imagery © 2016 Vantor). A computer model made them from satellite photos, for
          Metro Manila taken in 2018 and 2019. Not every tree is drawn, and some may have been cut or
          planted since.
        </p>
      </Item>
      <Item title="Trees, grass, pavement and water">
        <p className="m-0">
          <Ext href="https://esa-worldcover.org/en">ESA WorldCover 2021</Ext> (CC BY 4.0), a land
          cover map from the European Space Agency, used with OpenStreetMap buildings to estimate
          neighbourhood differences. © ESA WorldCover project 2021 / Contains modified Copernicus
          Sentinel data (2021) processed by ESA WorldCover consortium.
        </p>
      </Item>
      <Item title="Ground heat">
        <p className="m-0">
          <Ext href="https://www.usgs.gov/landsat-missions/landsat-8">Landsat 8, USGS and NASA</Ext>{' '}
          (public domain). It shows which ground and roofs run hotter than others, never degrees. It
          is the middle value of 11 clear dry-season mornings from 2013 to 2021. Data courtesy of the
          U.S. Geological Survey.
        </p>
      </Item>
      <Item title="City boundaries">
        <p className="m-0">
          Outlines of the 17 cities and municipalities of Metro Manila, used for place names. From{' '}
          <Ext href="https://data.humdata.org/dataset/cod-ab-phl">OCHA, NAMRIA and PSA on HDX</Ext>{' '}
          (CC BY-IGO), prepared by{' '}
          <Ext href="https://github.com/faeldon/philippines-json-maps">faeldon/philippines-json-maps</Ext>{' '}
          (MIT).
        </p>
      </Item>
    </ul>

    <h4 className="m-0 pt-1 text-sm font-bold">Methods</h4>
    <ul className="m-0 list-disc space-y-1.5 pl-5 text-xs leading-relaxed">
      <li>
        Heat index levels: <Ext href="https://www.pagasa.dost.gov.ph/weather/heat-index">PAGASA heat index</Ext>. For official readings, see <Ext href="https://iheatmap.pagasa.dost.gov.ph/">PAGASA’s iHeatMAP</Ext>
      </li>
      <li>
        Heat index formula (Rothfusz):{' '}
        <Ext href="https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml">US National Weather Service</Ext>
      </li>
      <li>
        UTCI: <Ext href="https://www.utci.org/">utci.org</Ext> and{' '}
        <Ext href="https://doi.org/10.1007/s00484-011-0454-1">Br&ouml;de and others, 2012</Ext>
      </li>
      <li>
        Heat from the sun and surroundings:{' '}
        <Ext href="https://doi.org/10.1007/s00484-020-01900-5">Di Napoli and others, 2020</Ext>; heat
        from a clear sky:{' '}
        <Ext href="https://doi.org/10.1029/WR011i005p00742">Brutsaert, 1975</Ext>
      </li>
      <li>
        Wet-bulb temperature: <Ext href="https://doi.org/10.1175/JAMC-D-11-0143.1">Stull, 2011</Ext>
      </li>
      <li>
        Outdoor WBGT weighting:{' '}
        <Ext href="https://www.osha.gov/otm/section-3-health-hazards/chapter-4">OSHA Technical Manual</Ext>.
        Tarsier&rsquo;s value is a modelled screening estimate, not an occupational safety instrument.
      </li>
      <li>
        Why cities hold heat: <Ext href="https://doi.org/10.1002/qj.49710845502">Oke, 1982</Ext> and{' '}
        <Ext href="https://doi.org/10.1175/BAMS-D-11-00019.1">Stewart and Oke, 2012</Ext>
      </li>
      <li>
        Tarsier&rsquo;s own code:{' '}
        <Ext href="https://github.com/niorski/tarsier">github.com/niorski/tarsier</Ext>
      </li>
    </ul>
    <p className={`m-0 text-xs ${MUTED}`}>
      For experts: under Options you can also switch the map to mean radiant temperature, wet-bulb
      temperature, outdoor WBGT, apparent temperature and an urban heat island adjustment, among
      others. Forecast values are snapped to a fixed grid so colours stay steady when you resize the
      window.
    </p>
  </Section>
);
