"""Scoring rules for 605 Intercept.

Everything here is a plain function on numpy arrays, so it can be tested
without downloading any model data. Units are SI unless a name says otherwise.

The thresholds are starting points taken from common forecasting practice.
They are meant to be tuned against the replay results, not trusted blindly.
"""
import numpy as np


def ramp(x, lo, hi):
    """0 at or below lo, 1 at or above hi, straight line between."""
    return np.clip((np.nan_to_num(x, nan=lo) - lo) / (hi - lo), 0.0, 1.0)


def saturate(x, scale):
    """0 to 1 curve: 63% of the way there when x equals scale."""
    return 1.0 - np.exp(-np.maximum(np.nan_to_num(x), 0.0) / scale)


def lcl_height(t2, td2):
    """Surface-parcel LCL height above ground, in metres (125 m per degree)."""
    return np.maximum(125.0 * (t2 - td2), 0.0)


def lapse_rate(t_low, t_high, z_low, z_high):
    """Lapse rate in C per km between two levels."""
    dz = np.maximum((z_high - z_low) / 1000.0, 0.5)
    return (t_low - t_high) / dz


def mixing_ratio(td, p):
    """Mixing ratio in g/kg from dewpoint (K) and pressure (Pa)."""
    tc = td - 273.15
    e = 6.112 * np.exp(17.67 * tc / (tc + 243.5))
    pm = p / 100.0
    return 622.0 * e / np.maximum(pm - e, 1.0)


def stp_fixed(cape, cin, lcl, srh1, shear6):
    """Fixed-layer significant tornado parameter (SPC form).

    Uses 90 mb mixed-layer CAPE and CIN, 0-1 km SRH and 0-6 km bulk shear,
    all taken directly from HRRR.
    """
    s = np.where(shear6 < 12.5, 0.0, np.minimum(shear6 / 20.0, 1.5))
    l = np.clip((2000.0 - lcl) / 1000.0, 0.0, 1.0)
    c = np.clip((200.0 - np.abs(cin)) / 150.0, 0.0, 1.0)
    return np.maximum(cape, 0) / 1500.0 * l * np.maximum(srh1, 0) / 150.0 * s * c


def ship(mucape, q, lr75, t500, shear6, fzl=None):
    """Significant hail parameter (SPC form, without the freezing-level term)."""
    t5 = np.minimum(t500 - 273.15, -5.5)
    sh = np.clip(shear6, 7.0, 27.0)
    qq = np.clip(q, 11.0, 13.6)
    v = np.maximum(mucape, 0) * qq * np.maximum(lr75, 0) * (-t5) * sh / 42.0e6
    v = np.where(mucape < 1300, v * np.maximum(mucape, 0) / 1300.0, v)
    v = np.where(lr75 < 5.8, v * np.maximum(lr75, 0) / 5.8, v)
    return v


def tornado_score(stp, uh25, uh02, refc):
    """Environment times evidence that the model actually builds a storm there."""
    env = saturate(stp, 1.6)
    storm = np.maximum.reduce([
        ramp(uh25, 25, 125),
        0.9 * ramp(uh02, 10, 50),
        0.35 * ramp(refc, 35, 50),
    ])
    return 100.0 * env * (0.25 + 0.75 * storm)


def hail_score(ship_v, uh25, hail_mm, refc):
    env = saturate(ship_v, 1.0)
    storm = np.maximum.reduce([
        ramp(uh25, 25, 110),
        ramp(hail_mm, 15, 50),
        0.35 * ramp(refc, 40, 55),
    ])
    return 100.0 * env * (0.2 + 0.8 * storm)


def wind_score(mucape, shear6, gust, refc):
    """Thunderstorm wind. Needs instability and a storm, so plain windy days score 0."""
    storm = ramp(refc, 35, 45) * ramp(mucape, 50, 400)
    env = saturate(mucape, 1500.0) * ramp(shear6, 5, 20)
    return 100.0 * storm * (0.3 * env + 0.7 * ramp(gust, 17, 36))


def winter_score(snow6_in, rate_in, gust_mph, vis_mi, ice6_in, t2f):
    """Heavy snow, blizzard conditions or ice over a 6-hour stretch."""
    snow = 0.75 * saturate(snow6_in, 4.0) + 0.25 * ramp(rate_in, 0.3, 2.0)
    blowing = ramp(gust_mph, 25, 45) * (1.0 - ramp(vis_mi, 0.25, 1.0))
    has_snow = ramp(snow6_in, 0.2, 1.5)
    snowy = snow * 0.75 + 0.35 * blowing * has_snow
    ice = saturate(ice6_in, 0.3)
    cold = 1.0 - ramp(t2f, 33.0, 37.0)
    return 100.0 * np.clip(np.maximum(snowy, ice) * cold, 0.0, 1.0)


def boundary_strength(u, v, t2, td2, psfc, refc, dx_km=3.0):
    """0 to 1: surface convergence lined up with a moisture or temperature gradient.

    Finds fronts, drylines and old outflow. Ground already under storms is left
    out, so a storm's own outflow does not count as the boundary that made it.
    """
    from scipy.ndimage import gaussian_filter, maximum_filter
    sm = lambda a: gaussian_filter(np.nan_to_num(a, nan=float(np.nanmean(a))), 4)
    us, vs = sm(u), sm(v)
    m = dx_km * 1000.0
    conv = -(np.gradient(us, m, axis=1) + np.gradient(vs, m, axis=0)) * 1e5
    q = mixing_ratio(td2, psfc)
    thv = t2 * (100000.0 / psfc) ** 0.2857 * (1 + 0.00061 * q)
    grad = lambda a: np.hypot(np.gradient(a, dx_km, axis=0), np.gradient(a, dx_km, axis=1)) * 100.0
    sharp = np.maximum(ramp(grad(sm(q)), 2, 10), ramp(grad(sm(thv)), 2, 10))
    stormy = maximum_filter(np.nan_to_num(refc), size=9) >= 30
    return np.where(stormy, 0.0, ramp(conv, 4, 20) * sharp)


def storm_length(refc, dx_km=3.0, dbz=40):
    """Length in km of the 40 dBZ echo each point belongs to (0 where there is none).

    A lone supercell is short. A squall line is long.
    """
    from scipy.ndimage import label, mean
    mask = np.nan_to_num(refc) >= dbz
    lab, n = label(mask, structure=np.ones((3, 3)))
    out = np.zeros(refc.shape, "float32")
    if not n:
        return out
    j, i = np.nonzero(mask)
    k = lab[j, i]
    c = np.bincount(k, minlength=n + 1).astype(float)
    c[0] = 1
    avg = lambda a: np.bincount(k, a, minlength=n + 1) / c
    mj, mi = avg(j.astype(float)), avg(i.astype(float))
    jj, ii = avg((j - mj[k]) ** 2), avg((i - mi[k]) ** 2)
    ji = avg((j - mj[k]) * (i - mi[k]))
    big = (jj + ii) / 2 + np.sqrt(((jj - ii) / 2) ** 2 + ji ** 2)
    out[j, i] = (np.maximum(np.sqrt(12 * big), 1) * dx_km)[k]
    return out


def solar_elevation(lat, lon, when):
    """Sun height in degrees. Good to about half a degree, plenty for daylight."""
    doy = when.timetuple().tm_yday
    hr = when.hour + when.minute / 60.0
    g = 2 * np.pi / 365.0 * (doy - 1 + (hr - 12) / 24.0)
    decl = (0.006918 - 0.399912 * np.cos(g) + 0.070257 * np.sin(g)
            - 0.006758 * np.cos(2 * g) + 0.000907 * np.sin(2 * g))
    eqt = 229.18 * (0.000075 + 0.001868 * np.cos(g) - 0.032077 * np.sin(g)
                    - 0.014615 * np.cos(2 * g) - 0.040849 * np.sin(2 * g))
    ha = np.radians((hr * 60 + eqt + 4 * lon) / 4.0 - 180.0)
    la = np.radians(lat)
    return np.degrees(np.arcsin(np.sin(la) * np.sin(decl)
                                + np.cos(la) * np.cos(decl) * np.cos(ha)))


def miles(lat1, lon1, lat2, lon2):
    a1, a2 = np.radians(lat1), np.radians(lat2)
    d = np.radians(lon2 - lon1)
    h = np.sin((a2 - a1) / 2) ** 2 + np.cos(a1) * np.cos(a2) * np.sin(d / 2) ** 2
    return 3958.8 * 2 * np.arcsin(np.sqrt(np.clip(h, 0, 1)))


def offset(lat, lon, east_km, north_km):
    return lat + north_km / 111.2, lon + east_km / (111.2 * np.cos(np.radians(lat)))
