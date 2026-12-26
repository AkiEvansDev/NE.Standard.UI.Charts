using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Primitives.Annotations;

namespace NE.Standard.UI.Charts;

/// <summary>
/// A line chart with the area under each series filled to the axis's zero, or to the series below it when stacked.
/// </summary>
[UIComponentPropertyBlock(typeof(IStackedChartComponent))]
[UIComponentPropertyDefault(nameof(IMarkerChartComponent.ShowMarkers), nameof(DefaultShowMarkers))]
public abstract partial class AreaChartComponent<T>(string? id = null) : LineChartComponent<T>(id), IStackedChartComponent
    where T : AreaChartComponent<T>, IUIComponentDefinition
{
    // A band is read by its shape, not point by point: the marks the line chart wears would only crowd it.
    private const bool DefaultShowMarkers = false;
}

/// <summary>
/// A line chart with the ground under each series filled, stacked where the series add up to something.
/// </summary>
public sealed class AreaChartComponent(string? id = null) : AreaChartComponent<AreaChartComponent>(id), IUIComponentDefinition
{
    /// <inheritdoc/>
    public static string ComponentTypeKey => "charts.area";
}
