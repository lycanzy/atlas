import json
from decimal import Decimal

from django import forms
from django.core.exceptions import ValidationError

from .models import StepSampleUsage, downstream_step_ids


class SampleUsageValidationError(ValidationError):
    pass


def replace_step_sample_usages(step, payload_json, accessible_samples):
    """Replace inputs when provided within the step save transaction."""
    if payload_json is None:
        return

    try:
        payload = json.loads(payload_json)
        if not isinstance(payload, list):
            raise ValueError
        sample_ids = [
            forms.IntegerField(min_value=1, max_value=2**63 - 1).clean(item['sample_id'])
            for item in payload
        ]
    except (TypeError, KeyError, ValueError, ValidationError) as exc:
        raise SampleUsageValidationError('请选择有效的输入样品。') from exc

    if len(sample_ids) != len(set(sample_ids)):
        raise SampleUsageValidationError('同一步骤不能重复选择同一样品。')

    samples = accessible_samples.in_bulk(sample_ids)

    usages = []
    quantity_field = forms.DecimalField(
        required=False, min_value=Decimal('0.0001'), max_digits=12, decimal_places=4,
    )
    unit_field = forms.CharField(required=False, max_length=50)
    downstream = downstream_step_ids(step.id) if sample_ids else set()
    for item, sample_id in zip(payload, sample_ids):
        sample = samples.get(sample_id)
        if sample is None or sample.step_id is None:
            raise SampleUsageValidationError('所选样品不存在或你没有权访问。')
        if sample.step_id == step.id:
            raise SampleUsageValidationError('不能使用当前步骤产出的样品。')
        if sample.step_id in downstream:
            raise SampleUsageValidationError('所选样品会形成循环谱系。')

        try:
            quantity = quantity_field.clean(item.get('quantity'))
            unit = unit_field.clean(item.get('unit'))
        except ValidationError as exc:
            raise SampleUsageValidationError(f'样品 {sample.sample_name} 的用量或单位无效。') from exc
        if (quantity is None) != (unit == ''):
            raise SampleUsageValidationError(f'样品 {sample.sample_name} 的用量和单位需一起填写。')
        usages.append(StepSampleUsage(step=step, sample=sample, quantity=quantity, unit=unit))

    # Keep references whose sources the current editor cannot see.
    step.sample_usages.filter(sample_id__in=accessible_samples.values('pk')).delete()
    StepSampleUsage.objects.bulk_create(usages)
