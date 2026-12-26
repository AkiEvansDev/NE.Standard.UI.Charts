using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Primitives.Annotations;

namespace NE.Standard.UI.Charts;

/// <summary>
/// Series drawn as filled shapes over spokes: a row's x names a spoke, and the y axis is the scale they share.
/// </summary>
[UIComponentPropertyBlock(typeof(IMarkerChartComponent))]
public abstract partial class RadarChartComponent<T>(string? id = null) : ChartComponentBase<T>(id), IMarkerChartComponent
    where T : RadarChartComponent<T>, IUIComponentDefinition
{
    /// <inheritdoc/>
    /// <remarks>Spokes have no x axis to window.</remarks>
    protected override bool HasWindow => false;
}

/// <summary>
/// Series drawn as filled shapes over spokes, one spoke per row.
/// </summary>
public sealed class RadarChartComponent(string? id = null) : RadarChartComponent<RadarChartComponent>(id), IUIComponentDefinition
{
    /// <inheritdoc/>
    public static string ComponentTypeKey => "charts.radar";
}
